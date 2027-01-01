import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { EmailService } from "../../notifications/services/email.service";
import { RedisService } from "../cache/redis.service";
import { escapeHtml } from "../html-escape";
import { setOpsAlertSink } from "./ops-alert-sink";

/**
 * Emails the platform owner when something needs a human (audit 8 D15):
 *
 *   - fiscal_rejected  an invoice the AEAT (Verifactu / TicketBAI / SII)
 *                      finally rejected or that failed for good;
 *   - job_failed       a scheduled job threw (see @MonitoredJob);
 *   - job_partial      a scheduled job went on, but some of its items failed
 *                      (JobFailures): one email a day per job;
 *   - client_error     a screen broke in somebody's browser (client-errors);
 *   - sums_mismatch    the nightly check found figures that do not add up
 *                      (monitoring);
 *   - test_booking     the automatic test booking failed (monitoring);
 *   - alert_test       the console's "Probar los avisos" button;
 *   - email_bounces    more permanent bounces in a day than the threshold;
 *   - email_complaints more spam complaints in a day than the threshold;
 *   - ai_spend         the month's AI spend passed 50 %, 80 % or 100 % of
 *                      the limit set in Anthropic (AiSpendService);
 *   - online_bookings_high    a salon has had half the online bookings it may
 *                      take in a day (public-booking-caps.ts);
 *   - online_bookings_stopped  a salon reached them: clients are being refused;
 *   - ai_spend_limit_reached  Anthropic refused a call: its spend limit was
 *                      reached and every AI call stops.
 *
 * At most one email per kind (and scope, when it has one: one salon's alert
 * must not hide another's) per hour (a day for those in WINDOW_SECONDS), across instances (Redis SET NX; the
 * in-memory fallback dedupes per instance). The ones held back are counted
 * and mentioned in the next email, so nothing floods the inbox and nothing
 * is silently lost.
 *
 * Recipient: OPS_ALERT_EMAIL, else FOUNDER_EMAIL, else admin@kiraroom.net.
 * Never throws: an alert that cannot be sent is logged.
 */
export type OpsAlertKind =
  | "fiscal_rejected"
  | "job_failed"
  | "job_partial"
  | "client_error"
  | "sums_mismatch"
  | "test_booking"
  | "alert_test"
  | "email_bounces"
  | "email_complaints"
  | "ai_spend"
  | "ai_spend_limit_reached"
  | "online_bookings_high"
  | "online_bookings_stopped";

export const OPS_ALERT_DEFAULT_EMAIL = "admin@kiraroom.net";
export const OPS_ALERT_WINDOW_SECONDS = 3600;
const DAY_SECONDS = 86_400;
/** Kinds that would repeat the same news every hour until somebody fixes it. */
const WINDOW_SECONDS: Partial<Record<OpsAlertKind, number>> = {
  job_partial: DAY_SECONDS,
  client_error: DAY_SECONDS,
  online_bookings_high: DAY_SECONDS,
  online_bookings_stopped: DAY_SECONDS,
};
const DEFAULT_THRESHOLDS = { bounces: 20, complaints: 3 };

export function opsAlertRecipient(env: NodeJS.ProcessEnv = process.env): string {
  return env.OPS_ALERT_EMAIL?.trim() || env.FOUNDER_EMAIL?.trim() || OPS_ALERT_DEFAULT_EMAIL;
}

function threshold(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

const SUBJECTS: Record<OpsAlertKind, string> = {
  fiscal_rejected: "Factura rechazada por Hacienda",
  job_failed: "Ha fallado una tarea programada",
  job_partial: "Una tarea programada ha fallado en parte",
  client_error: "Se ha roto una pantalla",
  sums_mismatch: "Hay cuentas que no cuadran",
  test_booking: "La reserva de prueba ha fallado",
  alert_test: "Prueba de los avisos",
  email_bounces: "Muchos rebotes de correo hoy",
  email_complaints: "Quejas de spam hoy",
  ai_spend: "Gasto de IA del mes",
  ai_spend_limit_reached: "La IA está parada: límite de gasto de Anthropic",
  online_bookings_high: "Muchas reservas online en un salón",
  online_bookings_stopped: "Un salón ha llegado al máximo de reservas online",
};

@Injectable()
export class OpsAlertService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OpsAlertService.name);

  constructor(
    private readonly email: EmailService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  onModuleInit(): void {
    setOpsAlertSink((kind, title, detail, scope) => this.notify(kind, title, detail, scope));
  }

  onModuleDestroy(): void {
    setOpsAlertSink(null);
  }

  /** Send one alert of this kind, unless one went out in its last window (an hour, or a day). */
  async notify(kind: OpsAlertKind, title: string, detail: string, scope?: string): Promise<boolean> {
    try {
      const window = WINDOW_SECONDS[kind] ?? OPS_ALERT_WINDOW_SECONDS;
      const key = scope ? `ops-alert:${kind}:${scope}` : `ops-alert:${kind}`;
      const heldKey = `${key}:held`;
      const claimed = this.redis ? await this.redis.setIfAbsent(key, new Date().toISOString(), window) : true;
      if (!claimed) {
        await this.redis?.increment(heldKey, Math.max(window * 2, OPS_ALERT_WINDOW_SECONDS * 24));
        this.logger.warn(`Ops alert ${kind} held back (one per ${window === DAY_SECONDS ? "day" : "hour"}): ${title}${scope ? ` [${scope}]` : ""}`);
        return false;
      }
      const heldRaw = this.redis ? await this.redis.get(heldKey) : null;
      const held = Number(heldRaw ?? 0) || 0;
      if (held > 0) await this.redis?.del(heldKey);

      const since = window === DAY_SECONDS ? "en el último día" : "en la última hora";
      const every = window === DAY_SECONDS ? "al día" : "por hora";
      const subject = `[KiraRoom] ${SUBJECTS[kind]}: ${title}`.slice(0, 200);
      const more = held > 0 ? `<p>Además, ${held} aviso(s) de este tipo ${since} que no se enviaron para no saturar el buzón. Mira los logs o GlitchTip.</p>` : "";
      const res = await this.email.sendEmail({
        to: opsAlertRecipient(),
        subject,
        html: `<p><strong>${escapeHtml(title)}</strong></p><pre style="white-space:pre-wrap;font-family:monospace">${escapeHtml(detail).slice(0, 4000)}</pre>${more}<p style="color:#64748b;font-size:12px">Aviso automático de la plataforma (máximo uno de cada tipo ${every}).</p>`,
        text: `${title}\n\n${detail.slice(0, 4000)}${held > 0 ? `\n\n+${held} aviso(s) más ${since}.` : ""}`,
      });
      if (!res?.success) {
        this.logger.warn(`Ops alert ${kind} not sent: ${res?.error ?? "unknown error"}`);
        // Not told to anybody: the next one of the day must not be held back.
        if (window === DAY_SECONDS) await this.redis?.del(key);
        return false;
      }
      return true;
    } catch (err) {
      this.logger.error(`Ops alert ${kind} failed: ${(err as Error).message}`);
      return false;
    }
  }

  /**
   * Count a Resend bounce or complaint event and alert when today's count
   * reaches the threshold (OPS_ALERT_BOUNCES_PER_DAY, default 20;
   * OPS_ALERT_COMPLAINTS_PER_DAY, default 3). Each Svix event id counts once.
   */
  async recordEmailEvent(type: "bounce" | "complaint", eventId: string | undefined, now: Date = new Date()): Promise<void> {
    if (!this.redis) return;
    try {
      if (eventId && !(await this.redis.setIfAbsent(`ops-alert:evt:${eventId}`, "1", 2 * 86400))) return;
      const day = now.toISOString().slice(0, 10);
      const count = await this.redis.increment(`ops-alert:count:${type}:${day}`, 2 * 86400);
      const limit =
        type === "bounce"
          ? threshold(process.env.OPS_ALERT_BOUNCES_PER_DAY, DEFAULT_THRESHOLDS.bounces)
          : threshold(process.env.OPS_ALERT_COMPLAINTS_PER_DAY, DEFAULT_THRESHOLDS.complaints);
      if (count >= limit) {
        await this.notify(
          type === "bounce" ? "email_bounces" : "email_complaints",
          `${count} ${type === "bounce" ? "rebotes permanentes" : "quejas de spam"} hoy (${day}, UTC)`,
          `El umbral es ${limit} al día. Revisa en Resend qué envíos los provocan (campañas, reportes de bugs, recordatorios) ` +
            "antes de que Resend limite la cuenta, que comparten todos los salones.",
        );
      }
    } catch (err) {
      this.logger.warn(`Could not count email ${type}: ${(err as Error).message}`);
    }
  }
}
