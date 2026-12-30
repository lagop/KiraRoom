import { Injectable, Logger } from "@nestjs/common";
import * as Sentry from "@sentry/node";
import { OpsAlertService, opsAlertRecipient } from "../common/ops-alerts/ops-alert.service";
import { probeSalon } from "./booking-probe.service";
import { WatchLogService, WatchRun } from "./watch-log.service";

export interface MonitoringStatus {
  /** Where the alerts are emailed. */
  recipient: string;
  /** Whether GlitchTip (or Sentry) has an address on this server. */
  errorTracker: boolean;
  sumsCheck: { last: WatchRun | null };
  bookingProbe: { salon: string | null; last: WatchRun | null };
}

export interface AlertTestResult {
  recipient: string;
  /** The email provider took it; whether it lands is for the inbox to say. */
  emailSent: boolean;
  /** The error left for GlitchTip; null when none is configured. */
  errorSent: boolean | null;
}

@Injectable()
export class MonitoringService {
  private readonly logger = new Logger(MonitoringService.name);

  constructor(
    private readonly alerts: OpsAlertService,
    private readonly log: WatchLogService,
  ) {}

  async status(): Promise<MonitoringStatus> {
    return {
      recipient: opsAlertRecipient(),
      errorTracker: trackerConfigured(),
      sumsCheck: { last: await this.log.last("sums_check") },
      bookingProbe: { salon: probeSalon(), last: await this.log.last("booking_probe") },
    };
  }

  async test(now: Date = new Date()): Promise<AlertTestResult> {
    const reference = now.toISOString().slice(0, 19).replace("T", " ");
    this.logger.log(`Alerts tested from the console (${reference} UTC)`);
    let errorSent: boolean | null = null;
    if (trackerConfigured()) {
      const error = new Error(`Prueba de los avisos (${reference} UTC)`);
      error.name = "AlertTest";
      Sentry.captureException(error, { tags: { source: "alert-test" } });
      errorSent = await Sentry.flush(5000);
    }
    const emailSent = await this.alerts.notify(
      "alert_test",
      `${reference} UTC`,
      [
        "Si lees esto, los avisos por correo llegan. No ha fallado nada.",
        errorSent === null
          ? "El registro de errores (GlitchTip) no está configurado en este servidor."
          : `En GlitchTip debe haber aparecido un error llamado «Prueba de los avisos (${reference} UTC)». Puedes darlo por resuelto.`,
      ].join("\n\n"),
      // Its own scope: pressing the button twice sends two.
      reference,
    );
    return { recipient: opsAlertRecipient(), emailSent, errorSent };
  }
}

function trackerConfigured(): boolean {
  return !!(process.env.SENTRY_DSN || process.env.GLITCHTIP_DSN);
}
