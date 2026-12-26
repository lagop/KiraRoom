import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Cron } from "@nestjs/schedule";
import { Prisma } from "@prisma/client";
import { addDays, salonToday } from "../../analytics/analytics-metrics";
import { MonitoredJob } from "../../common/ops-alerts/ops-alert-sink";
import { opsAlertRecipient } from "../../common/ops-alerts/ops-alert.service";
import { PrismaService } from "../../common/prisma/prisma.service";
import { EmailService } from "../../notifications/services/email.service";
import { CONSOLE_TIME_ZONE } from "../platform-metrics";
import { COOLDOWN_DAYS, freshSignals, proposalKey } from "./briefing-signals";
import { renderBriefingEmail } from "./briefing-email";
import { OwnerBriefingDataService } from "./owner-briefing-data.service";
import { OwnerBriefingWriterService } from "./owner-briefing-writer.service";

/** On only with exactly "true". Off by default. */
export const OWNER_BRIEFING_FLAG = "OWNER_BRIEFING_ENABLED";

export const briefingEnabled = (value: string | undefined | null) => value?.trim().toLowerCase() === "true";
export const ownerBriefingTask = (day: string) => `owner-briefing:${day}`;

/**
 * The platform owner's daily email: up to three things to do today, with
 * the draft ready. It proposes and nothing else: no salon is written to,
 * charged or changed from here.
 *
 * 08:10 on the console's clock, to the same address as the ops alerts. Once a day:
 * the run claims a maintenance_tasks row (unique), as the Monday digest
 * does. It fires every hour until 14:10, so a missed or failed 08:10 run is
 * caught up the same morning.
 */
@Injectable()
export class OwnerBriefingScheduler {
  private readonly logger = new Logger(OwnerBriefingScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly data: OwnerBriefingDataService,
    private readonly writer: OwnerBriefingWriterService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  @Cron("10 8-14 * * *", { timeZone: CONSOLE_TIME_ZONE })
  @MonitoredJob("OwnerBriefingScheduler.daily")
  async daily(): Promise<boolean> {
    if (!briefingEnabled(this.config.get<string>(OWNER_BRIEFING_FLAG))) return false;
    return this.sendDay(new Date());
  }

  /** Sends today's briefing unless it already went out. True when sent now. */
  async sendDay(now: Date = new Date()): Promise<boolean> {
    const day = salonToday(CONSOLE_TIME_ZONE, now);
    const name = ownerBriefingTask(day);
    try {
      await this.prisma.maintenanceTask.create({ data: { name, completedAt: now } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return false;
      throw err;
    }
    try {
      const facts = await this.data.build(now);
      const signals = freshSignals(facts.signals, await this.proposedLately(day));
      const briefing = await this.writer.write(facts, signals, now);
      const contacts = await this.data.contacts(briefing.actions.map((a) => a.signal.salonId));
      const res = await this.email.sendEmail({
        to: opsAlertRecipient(),
        ...renderBriefingEmail(facts, briefing, contacts),
        idempotencyKey: name,
      });
      if (!res?.success) throw new Error(`owner briefing not sent: ${res?.error ?? "unknown error"}`);
      await this.prisma.maintenanceTask.update({
        where: { name },
        data: {
          result: {
            signals: facts.signals.length,
            source: briefing.source,
            // Salon ids and reasons, so tomorrow's does not repeat them.
            proposed: briefing.actions.map((a) => proposalKey(a.signal)),
          },
        },
      });
      this.logger.log(`Owner briefing ${name} sent (${briefing.actions.length} actions, ${briefing.source})`);
      return true;
    } catch (err) {
      // Release the claim so a later hour retries; @MonitoredJob alerts.
      await this.prisma.maintenanceTask.delete({ where: { name } }).catch(() => undefined);
      throw err;
    }
  }

  /** What the last COOLDOWN_DAYS briefings already proposed. */
  private async proposedLately(day: string): Promise<Set<string>> {
    const names = Array.from({ length: COOLDOWN_DAYS }, (_, i) => ownerBriefingTask(addDays(day, -(i + 1))));
    const rows = await this.prisma.maintenanceTask.findMany({ where: { name: { in: names } }, select: { result: true } });
    const out = new Set<string>();
    for (const r of rows) {
      const proposed = (r.result as { proposed?: unknown } | null)?.proposed;
      if (Array.isArray(proposed)) for (const p of proposed) if (typeof p === "string") out.add(p);
    }
    return out;
  }
}
