import { Injectable, Logger, Optional } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { PrismaService } from "../common/prisma/prisma.service";
import { RedisService } from "../common/cache/redis.service";
import { runUnscoped } from "../common/tenancy/tenant.context";
import { JobFailures, MonitoredJob } from "../common/ops-alerts/ops-alert-sink";
import { OpsAlertService } from "../common/ops-alerts/ops-alert.service";
import { WatchLogService } from "./watch-log.service";
import { SUMS_CHECKS, SumsCheck, SumsRow } from "./sums-check";

const DAY_MS = 86_400_000;
/** Three nights: one missed run (a deploy, a restart) is caught up on the next. */
const LOOK_BACK_DAYS = 3;
/** The same record is not told again for this long. */
const TOLD_SECONDS = 30 * 86_400;
/** Rows of each check written out in the email; the rest are counted. */
const ROWS_IN_EMAIL = 8;

export interface SumsFinding {
  check: string;
  title: string;
  rows: SumsRow[];
}

/**
 * Every night, whether the money of every salon adds up (sums-check.ts). A
 * figure that does not is a fault of ours that no screen shows: without
 * this, the first to see it is the salon, at the end of the month.
 *
 * It only reads and tells: one email with the new differences, by record
 * id, with no client's or salon's name in it. Correcting them is for a
 * person.
 */
@Injectable()
export class SumsCheckService {
  private readonly logger = new Logger(SumsCheckService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: OpsAlertService,
    private readonly log: WatchLogService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  /** 02:45 UTC: before the 03:00 clean-ups and with the tills of the day closed. */
  @Cron("45 2 * * *")
  @MonitoredJob("SumsCheckService.nightly")
  async nightly(): Promise<SumsFinding[]> {
    return this.run(new Date());
  }

  /** Runs every check, tells the differences not told yet, and returns those. */
  async run(now: Date): Promise<SumsFinding[]> {
    const since = new Date(now.getTime() - LOOK_BACK_DAYS * DAY_MS);
    const failures = new JobFailures("SumsCheckService.nightly");
    const found: SumsFinding[] = [];
    for (const check of SUMS_CHECKS) {
      try {
        const rows = await this.newRows(check, await this.rowsOf(check, since));
        if (rows.length) found.push({ check: check.key, title: check.title, rows });
      } catch (err) {
        this.logger.error(`Sums check ${check.key} failed: ${(err as Error).message}`);
        failures.add(check.key, err);
      }
    }
    await failures.report();
    await this.log.record("sums_check", {
      at: now.toISOString(),
      ok: !found.length && !failures.count,
      ...((found.length || failures.count) && {
        detail: [...found.map((f) => `${f.title}: ${f.rows.length}`), ...(failures.count ? [`${failures.count} sin poder comprobar`] : [])].join(". "),
      }),
    });
    if (!found.length) {
      this.logger.log(`Sums check: ${SUMS_CHECKS.length - failures.count} checks, all add up`);
      return found;
    }
    const total = found.reduce((n, f) => n + f.rows.length, 0);
    this.logger.warn(`Sums check: ${total} difference(s): ${found.map((f) => `${f.check} ${f.rows.length}`).join(", ")}`);
    const sent = await this.alerts.notify("sums_mismatch", `${total} ${total === 1 ? "caso" : "casos"}`, sumsEmail(found));
    // Not told to anybody: told tomorrow.
    if (!sent) await this.forget(found);
    return found;
  }

  rowsOf(check: SumsCheck, since: Date): Promise<SumsRow[]> {
    return runUnscoped(() => this.prisma.$queryRaw<SumsRow[]>(check.sql(since)));
  }

  private async newRows(check: SumsCheck, rows: SumsRow[]): Promise<SumsRow[]> {
    if (!this.redis) return rows;
    const fresh: SumsRow[] = [];
    for (const row of rows) {
      if (await this.redis.setIfAbsent(toldKey(check.key, row), "1", TOLD_SECONDS)) fresh.push(row);
    }
    return fresh;
  }

  private async forget(found: SumsFinding[]): Promise<void> {
    for (const f of found) for (const row of f.rows) await this.redis?.del(toldKey(f.check, row));
  }
}

function toldKey(check: string, row: SumsRow): string {
  return `sums-check:${check}:${row.id}`;
}

/** The email's text. Amounts in cents, as stored, so they can be looked up as they are. */
export function sumsEmail(found: SumsFinding[]): string {
  const blocks = found.map((f) => {
    const rows = f.rows.slice(0, ROWS_IN_EMAIL).map((r) => `- salón ${r.tenantId}, registro ${r.id}: ${r.detail}`);
    const more = f.rows.length - rows.length;
    return [`${f.title} (${f.rows.length})`, ...rows, ...(more > 0 ? [`- y ${more} más`] : [])].join("\n");
  });
  return [
    "Comprobación de esta noche. Importes en céntimos. No se ha cambiado nada.",
    ...blocks,
    "Cada caso se avisa una sola vez en 30 días.",
  ].join("\n\n");
}
