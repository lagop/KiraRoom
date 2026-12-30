import { Injectable, Logger, Optional } from "@nestjs/common";
import * as Sentry from "@sentry/node";
import { RedisService } from "../common/cache/redis.service";
import { OpsAlertService } from "../common/ops-alerts/ops-alert.service";
import { breaksThePage, ClientErrorReport, cleanReport, fingerprint, isNoise } from "./client-error";

const DAY_SECONDS = 86_400;
/** A background error is told once it has happened this many times in a day. */
export const REPEATS_TO_ALERT = 5;
/** The door is open to anybody: whatever is posted to it, no more emails than these a day. */
export const MAX_ALERTS_PER_DAY = 10;
/** Of one failure, sent to GlitchTip each day; the rest only count. */
const MAX_EVENTS_PER_DAY = 20;

/**
 * Errors that happen in the browser. Until now a broken screen was known
 * only when a salon wrote to say so: the server had answered well.
 *
 * Each one goes to the log and to GlitchTip. The platform owner is emailed
 * when a page was lost, or when something in the background keeps failing:
 * once a day for each different failure, MAX_ALERTS_PER_DAY in all.
 * Nothing about who was looking is kept: no account, address or device.
 */
@Injectable()
export class ClientErrorsService {
  private readonly logger = new Logger("ClientError");

  constructor(
    private readonly alerts: OpsAlertService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  async record(raw: ClientErrorReport, now: Date = new Date()): Promise<"ignored" | "counted" | "alerted"> {
    if (isNoise(raw)) return "ignored";
    const report = cleanReport(raw);
    const id = fingerprint(report);
    const day = now.toISOString().slice(0, 10);
    const times = this.redis ? await this.redis.increment(`client-error:${day}:${id}`, DAY_SECONDS) : 1;

    if (times <= MAX_EVENTS_PER_DAY) {
      this.logger.warn(`${report.kind} on ${report.path}: ${report.message} [${id}${report.digest ? ` digest ${report.digest}` : ""}]`);
      const error = new Error(report.message);
      error.name = "ClientError";
      error.stack = report.stack ?? `ClientError: ${report.message}`;
      Sentry.captureException(error, {
        fingerprint: ["client-error", id],
        tags: { source: "browser", "client.kind": report.kind, "client.screen": report.path },
        extra: { digest: report.digest },
      });
    }

    const alert = breaksThePage(report.kind) ? times === 1 : times === REPEATS_TO_ALERT;
    if (!alert) return "counted";
    const sentToday = this.redis ? await this.redis.increment(`client-error:alerts:${day}`, DAY_SECONDS) : 1;
    if (sentToday > MAX_ALERTS_PER_DAY) {
      this.logger.warn(`Alert for ${id} not sent: ${MAX_ALERTS_PER_DAY} already today`);
      return "counted";
    }
    await this.alerts.notify(
      "client_error",
      report.path,
      [
        breaksThePage(report.kind)
          ? "Alguien se ha encontrado la pantalla de error en lugar de la página."
          : `Ha fallado ${times} veces hoy sin llegar a tirar la página.`,
        "",
        `Pantalla: ${report.path}`,
        `Error: ${report.message}`,
        ...(report.digest ? [`Referencia en el registro del servidor web: ${report.digest}`] : []),
        `Referencia: ${id}`,
        "",
        ...(report.stack ? ["Lo que envió el navegador:", report.stack.slice(0, 1500)] : []),
      ].join("\n"),
      id,
    );
    return "alerted";
  }
}
