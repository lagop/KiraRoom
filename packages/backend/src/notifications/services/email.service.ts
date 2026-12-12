import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Resend } from "resend";
import { clientText as t } from "../../translations/client-texts";
import { TranslationsService } from "../../translations/translations.service";
import { PrismaService } from "../../common/prisma/prisma.service";
import { PlatformEmailConfigService } from "../../platform/platform-email-config.service";
import { EmailSettings, senderWithName } from "../../platform/email-settings";
import { isPlaceholderEmail } from "../../common/placeholder-email";
import { anonymizationDate } from "../../saas/retention/salon-retention";
import { escapeHtml } from "../../common/html-escape";
import { TRIAL_GRACE_DAYS } from "@kira/shared";

/**
 * How long a send may take before the caller gives up on it. Resend's client
 * has no timeout of its own, so a hung provider used to hold a scheduler
 * tick (and every reminder after it) indefinitely.
 */
export const EMAIL_SEND_TIMEOUT_MS = 15_000;

/** Rejects when `promise` has not settled within `ms`. The request itself is not aborted. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Email provider did not answer within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export interface EmailOptions {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  sendAt?: Date; // For scheduling emails with Resend
  /** Extra RFC 822 headers, passed through to Resend as given. */
  headers?: Record<string, string>;
  /**
   * Resend's Idempotency-Key: a retry with the same key within 24 hours is
   * not delivered twice (e.g. after a send that timed out but went through).
   */
  idempotencyKey?: string;
  /** Files attached to the email (an invoice's PDF). */
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
  /**
   * The display name in front of the platform's sender address (a salon's
   * name on its campaigns). The address itself never changes. Cleaned of
   * quotes and line breaks (senderWithName).
   */
  fromName?: string;
  /**
   * Resend tags, returned with every webhook event for this email: how a
   * late complaint finds the salon it was about (ResendEventsService).
   * Names and values: ASCII letters, digits, "_" and "-".
   */
  tags?: Array<{ name: string; value: string }>;
}

/** What a send returned. */
export interface EmailSendResult {
  success: boolean;
  id?: string;
  error?: string;
  /** The provider's HTTP status, when it answered with an error. */
  statusCode?: number | null;
  /**
   * Whether trying again later may work: a rate limit (429), a provider
   * error (5xx), no answer at all (timeout, network). A refused address or
   * a bad request is not.
   */
  retryable?: boolean;
}

/** Resend errors worth retrying, by their status or name. */
export function isRetryableSendError(error: { statusCode?: number | null; name?: string } | null | undefined): boolean {
  if (!error) return false;
  const status = error.statusCode ?? null;
  if (status === null) return true; // no HTTP answer: network or timeout
  if (status === 429 || status >= 500) return true;
  return error.name === "concurrent_idempotent_requests";
}

export interface BatchEmailOptions {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text?: string;
  reply_to?: string;
  send_at?: string; // ISO 8601 format for scheduled delivery
}

export interface AppointmentEmailData {
  clientName: string;
  clientEmail: string;
  serviceName: string;
  professionalName: string;
  date: string;
  time: string;
  salonName: string;
  salonAddress?: string;
  salonPhone?: string;
  /**
   * The salon's location the appointment is at, when it has several
   * (multi-location/client-locations.ts, bookingPlace); salonAddress is then
   * that location's address.
   */
  locationName?: string;
  /**
   * The salon's booking page, when the email invites to book again (a
   * cancellation because the professional is away or the salon is closed).
   */
  bookingUrl?: string;
  /**
   * The booking waits for the salon to confirm it: the confirmation email
   * says the request was received ("te confirmará la cita"), not that the
   * appointment is confirmed. The "confirmada" one goes when it confirms.
   */
  pending?: boolean;
  /** The client's "Cancelar mi cita" page (appointments/public-cancel-link.ts), when she may use it. */
  cancelUrl?: string;
  /**
   * The salon's contact email (Tenant.email): replies go there, not to the
   * platform's sender. Empty: no Reply-To.
   */
  salonEmail?: string | null;
  /**
   * The salon's online cancellation deadline (Tenant.minCancelHours), passed
   * when it has no policy text of its own: the confirmation with a cancel
   * link then says "Puedes cancelar online hasta N h antes".
   */
  minCancelHours?: number;
  /**
   * Not used: the appointment emails are in Spanish. No caller knows the
   * salon's language today, and the dates they pass are already Spanish.
   */
  language?: string;
}

/**
 * What every read-only email says about the data (audit 7 D7): it can be
 * exported until the end of the read-only period, and is anonymised 30 days
 * after (saas/retention/salon-retention.ts). The same wording as the terms,
 * the privacy policy and the panel's read-only notice.
 */
export function retentionSentence(readOnlyUntil: Date): string {
  return `Puedes exportar tus datos hasta el ${formatLongDateEs(readOnlyUntil)}; después se anonimizan, el ${formatLongDateEs(anonymizationDate(readOnlyUntil))}. Las facturas emitidas se conservan, como exige la ley.`;
}

/** "23 de noviembre de 2026", in Madrid time so a late-UTC instant shows the right day. */
export function formatLongDateEs(date: Date, timeZone = "Europe/Madrid"): string {
  return date.toLocaleDateString("es-ES", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone,
  });
}

/**
 * An appointment's date as the client reads it. A calendar day
 * ("2026-11-02", what the reminder scheduler passes, or its midnight-UTC
 * serialisation) becomes "lunes, 2 de noviembre de 2026"; it is the salon's
 * own calendar day, so it is read in UTC and never shifts. Anything else is
 * already a formatted date and is shown as given.
 */
export function displayDate(date: string): string {
  const value = String(date ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.000)?Z)?$/.exec(value);
  if (!m) return value;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toLocaleDateString("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Copy of KiraRoom's emails to a salon during its trial. Plain text with no
 * HTML special characters: each line goes as it is into both the HTML and
 * the text version.
 */
export const TRIAL_TIPS_FOOTER =
  "Durante la prueba te mandaremos como mucho unos pocos consejos; puedes darte de baja con un clic.";
/** What confirming the owner's email turns on (VerifiedOwnerEmailGuard, the page's indexing). */
export const VERIFY_UNLOCKS =
  "Al confirmarlo se activan los emails a tus clientas, los cobros online y que tu salón aparezca en Google.";
export const SHARE_PLACES = [
  "En la bio de Instagram: pégalo en «Editar perfil», en «Enlaces».",
  "En tu estado de WhatsApp, con una foto de un trabajo tuyo.",
  "En tu perfil de Google (Google Business Profile), como enlace de reservas o sitio web.",
] as const;
export const FIRST_BOOKING_TIPS = [
  "Manda el enlace por WhatsApp a tus clientas de siempre: «Ya puedes pedir cita online aquí».",
  "Imprime tu QR desde Compartir y ponlo en el mostrador o en el espejo.",
  "Añade el enlace a la bio de Instagram y a tu perfil de Google, que es donde te buscan.",
] as const;

/** The appointment card's look in the confirmation and reminders. */
const cardDefault = () => ({
  title: t("email.appointment.cardTitle"),
  background: "#f9fafb",
  border: "#e5e7eb",
  titleColor: "#111827",
  accent: "#667eea",
});

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private resend: Resend | null = null;
  /** The key `resend` was built with: a new one in the console builds a new client. */
  private resendKey: string | null = null;

  constructor(
    private configService: ConfigService,
    private translationsService: TranslationsService,
    private readonly prisma: PrismaService,
    // The platform console's settings, falling back to the server's .env.
    // Always injected in the app (a module that forgets PlatformModule fails
    // at boot); tests that build the service by hand leave it out.
    private readonly platformEmail?: PlatformEmailConfigService,
  ) {}

  /** API key, sender and webhook secret in force (console, else .env). */
  private settings(): EmailSettings {
    if (this.platformEmail) return this.platformEmail.current();
    return {
      apiKey: this.configService.get<string>("RESEND_API_KEY") || null,
      from: this.configService.get<string>("EMAIL_FROM") || null,
      webhookSecret: this.configService.get<string>("RESEND_WEBHOOK_SECRET") || null,
    };
  }

  /** The Resend client for the key in force, or null when there is none. */
  private client(): Resend | null {
    const key = this.settings().apiKey;
    if (!key) return null;
    if (!this.resend || key !== this.resendKey) {
      this.resend = new Resend(key);
      this.resendKey = key;
    }
    return this.resend;
  }

  private fromAddress(): string {
    return this.settings().from || "noreply@yourdomain.com";
  }

  /**
   * Check if email service is configured
   */
  isConfigured(): boolean {
    return !!this.settings().apiKey;
  }

  /** Whether Resend's delivery events can be verified (webhook secret set). */
  isTrackingConfigured(): boolean {
    return !!this.settings().webhookSecret;
  }

  /**
   * Send raw email
   */
  async sendEmail(options: EmailOptions): Promise<EmailSendResult> {
    const resend = this.client();
    if (!resend) {
      this.logger.warn("Email service not configured - skipping email send");
      return { success: false, error: "Email service not configured" };
    }

    const to = this.deliverableRecipients(options.to);
    if (!to.length) {
      this.logger.warn("Email to a placeholder address only - skipping email send");
      return { success: false, error: "No deliverable recipient" };
    }

    const from = options.fromName ? senderWithName(options.fromName, this.fromAddress()) : this.fromAddress();

    const headers = this.buildHeaders(options);

    try {
      const { data, error } = await withTimeout(
        resend.emails.send(
          {
            from,
            to,
            subject: options.subject,
            html: options.html,
            text: options.text,
            replyTo: options.replyTo,
            headers,
            ...(options.attachments?.length ? { attachments: options.attachments } : {}),
            ...(options.tags?.length ? { tags: options.tags } : {}),
          },
          options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined,
        ),
        EMAIL_SEND_TIMEOUT_MS,
      );

      if (error) {
        this.logger.error(`Failed to send email: ${error.message}`);
        const statusCode = (error as { statusCode?: number | null }).statusCode ?? null;
        return {
          success: false,
          error: error.message,
          statusCode,
          retryable: isRetryableSendError({ statusCode, name: (error as { name?: string }).name }),
        };
      }

      this.logger.log(`Email sent successfully: ${data?.id}`);
      return { success: true, id: data?.id };
    } catch (err) {
      // A timeout or a network failure: the provider never answered.
      const errorMessage = err instanceof Error ? err.message : "Unknown error";
      this.logger.error(`Failed to send email: ${errorMessage}`);
      return { success: false, error: errorMessage, retryable: true };
    }
  }

  /**
   * Send a scheduled email (sent at a specific time using Resend's scheduling)
   */
  async sendScheduledEmail(
    options: EmailOptions,
  ): Promise<{ success: boolean; id?: string; error?: string }> {
    const resend = this.client();
    if (!resend) {
      this.logger.warn("Email service not configured - skipping email send");
      return { success: false, error: "Email service not configured" };
    }

    const to = this.deliverableRecipients(options.to);
    if (!to.length) {
      this.logger.warn("Email to a placeholder address only - skipping email send");
      return { success: false, error: "No deliverable recipient" };
    }

    const from = this.fromAddress();

    try {
      // Build email payload with optional scheduling
      const emailPayload: any = {
        from,
        to,
        subject: options.subject,
        html: options.html,
        text: options.text,
        replyTo: options.replyTo,
        headers: this.buildHeaders(options),
      };

      // Add scheduled time if provided (Resend accepts send_at as Unix timestamp)
      if (options.sendAt) {
        emailPayload.send_at = Math.floor(options.sendAt.getTime() / 1000);
      }

      const { data, error } = await withTimeout(
        resend.emails.send(
          emailPayload,
          options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined,
        ),
        EMAIL_SEND_TIMEOUT_MS,
      );

      if (error) {
        this.logger.error(`Failed to send scheduled email: ${error.message}`);
        return { success: false, error: error.message };
      }

      this.logger.log(`Scheduled email sent successfully: ${data?.id}`);
      return { success: true, id: data?.id };
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "Unknown error";
      this.logger.error(`Failed to send scheduled email: ${errorMessage}`);
      return { success: false, error: errorMessage };
    }
  }

  /**
   * Send batch emails using Resend's batch API
   * Can be used for bulk sending with optional scheduling
   */
  async sendBatchEmails(
    emails: BatchEmailOptions[],
  ): Promise<{ success: boolean; ids?: string[]; error?: string }> {
    const resend = this.client();
    if (!resend) {
      this.logger.warn(
        "Email service not configured - skipping batch email send",
      );
      return { success: false, error: "Email service not configured" };
    }

    emails = emails
      .map((email) => ({ ...email, to: this.deliverableRecipients(email.to) }))
      .filter((email) => email.to.length > 0);
    if (emails.length === 0) {
      return { success: true, ids: [] };
    }

    try {
      const { data, error } = await withTimeout(resend.batch.send(emails), EMAIL_SEND_TIMEOUT_MS);

      if (error) {
        this.logger.error(`Failed to send batch emails: ${error.message}`);
        return { success: false, error: error.message };
      }

      // Resend batch returns data with a data property containing the array
      const batchData = data as unknown as { data?: Array<{ id: string }> };
      const ids = batchData?.data?.map((email) => email.id) || [];
      this.logger.log(`Batch emails sent successfully: ${ids.length} emails`);
      return { success: true, ids };
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "Unknown error";
      this.logger.error(`Failed to send batch emails: ${errorMessage}`);
      return { success: false, error: errorMessage };
    }
  }

  /**
   * An appointment email goes out in the salon's name (like its campaigns),
   * and the client's reply reaches the salon when it has an email.
   */
  private salonSender(data: AppointmentEmailData): Pick<EmailOptions, "fromName" | "replyTo"> {
    const replyTo = (data.salonEmail ?? "").trim();
    return {
      ...(data.salonName ? { fromName: data.salonName } : {}),
      ...(replyTo && !isPlaceholderEmail(replyTo) ? { replyTo } : {}),
    };
  }

  /** "Puedes cancelar online hasta 24 h antes.", when the email has a cancel link and the salon no policy text. */
  private cancelDeadline(data: AppointmentEmailData): string {
    if (!data.cancelUrl || data.minCancelHours === undefined || data.minCancelHours === null) return "";
    const hours = Math.max(0, Math.round(Number(data.minCancelHours)));
    if (!Number.isFinite(hours)) return "";
    return hours > 0 ? t("email.appointment.cancelDeadlineHours", { hours }) : t("email.appointment.cancelDeadlineNow");
  }

  /** The recipients without KiraRoom's placeholder addresses (never deliverable). */
  private deliverableRecipients(to: string | string[]): string[] {
    return (Array.isArray(to) ? to : [to]).filter((address) => !isPlaceholderEmail(address));
  }

  /**
   * The appointment emails to the client: confirmation, 24 h / 1 h reminder,
   * cancellation and change of date.
   *
   * In Spanish, signed with the salon's own name. They used to be in English
   * (the confirmation half and half), and a SALON_NAME setting of the server
   * replaced every salon's name with one. Every value in the HTML is escaped;
   * the plain-text part and the subject are not HTML.
   */
  async sendAppointmentConfirmation(
    data: AppointmentEmailData,
  ): Promise<{ success: boolean; id?: string; error?: string }> {
    const subject = data.pending
      ? t("email.appointment.pending.subject", { salon: data.salonName })
      : t("email.appointment.confirmed.subject", { salon: data.salonName });
    return this.sendEmail({
      to: data.clientEmail,
      subject,
      html: this.generateConfirmationHtml(data),
      text: this.generateConfirmationText(data),
      ...this.salonSender(data),
    });
  }

  /**
   * A booking the salon did not confirm in time (pending-booking-expiry):
   * it has been cancelled, and the client is told so, with a link to book
   * again when the salon has a booking page.
   */
  async sendBookingNotConfirmed(
    data: AppointmentEmailData,
  ): Promise<{ success: boolean; id?: string; error?: string }> {
    return this.sendEmail({
      to: data.clientEmail,
      subject: t("email.appointment.notConfirmed.subject", { salon: data.salonName }),
      ...this.salonSender(data),
      html: this.appointmentHtml(data, {
        title: t("email.appointment.notConfirmed.title"),
        intro: t("email.appointment.notConfirmed.intro", { salon: this.escapeHtml(data.salonName) }),
        card: { title: t("email.appointment.notConfirmed.cardTitle"), background: "#fef2f2", border: "#fecaca", titleColor: "#991b1b", accent: "#f87171" },
        rows: this.appointmentRows(data),
        closing: data.bookingUrl
          ? t("email.appointment.notConfirmed.closingWithLink", this.linkTo(data.bookingUrl))
          : t("email.appointment.notConfirmed.closing"),
      }),
      text: this.appointmentText(data, {
        title: t("email.appointment.notConfirmed.title"),
        intro: t("email.appointment.notConfirmed.intro", { salon: data.salonName }),
        cardTitle: t("email.appointment.notConfirmed.cardTitle"),
        closing: data.bookingUrl
          ? t("email.appointment.notConfirmed.closingWithUrl", { url: data.bookingUrl })
          : t("email.appointment.notConfirmed.closing"),
      }),
    });
  }

  /**
   * Send appointment reminder (24h or 1h)
   */
  async sendAppointmentReminder(
    data: AppointmentEmailData,
    hoursBefore: number,
    options: Pick<EmailOptions, "idempotencyKey"> = {},
  ): Promise<{ success: boolean; id?: string; error?: string }> {
    const subject =
      hoursBefore === 1
        ? t("email.appointment.reminder.subjectSoon", { salon: data.salonName })
        : t("email.appointment.reminder.subjectTomorrow", { salon: data.salonName, service: data.serviceName });

    return this.sendEmail({
      to: data.clientEmail,
      subject,
      html: this.generateReminderHtml(data, hoursBefore),
      text: this.generateReminderText(data, hoursBefore),
      ...this.salonSender(data),
      idempotencyKey: options.idempotencyKey,
    });
  }

  /**
   * Send appointment cancellation
   */
  async sendAppointmentCancellation(
    data: AppointmentEmailData,
    reason?: string,
  ): Promise<{ success: boolean; id?: string; error?: string }> {
    const subject = t("email.appointment.cancelled.subject", {
      salon: data.salonName,
      service: data.serviceName,
      date: displayDate(data.date),
    });
    return this.sendEmail({
      to: data.clientEmail,
      subject,
      html: this.generateCancellationHtml(data, reason),
      text: this.generateCancellationText(data, reason),
      ...this.salonSender(data),
    });
  }

  /**
   * Send appointment rescheduling notification
   */
  async sendAppointmentRescheduled(
    data: AppointmentEmailData,
    oldDate: string,
    oldTime: string,
  ): Promise<{ success: boolean; id?: string; error?: string }> {
    const subject = t("email.appointment.rescheduled.subject", {
      salon: data.salonName,
      date: displayDate(data.date),
      time: data.time,
    });
    return this.sendEmail({
      to: data.clientEmail,
      subject,
      html: this.generateRescheduledHtml(data, oldDate, oldTime),
      text: this.generateRescheduledText(data, oldDate, oldTime),
      ...this.salonSender(data),
    });
  }

  // ==================== Tenant onboarding (Sprint 2 / 2.1) ====================

  /**
   * Send a magic-link invite email. Used by `InvitesService` when a
   * SaaS admin mints a `TenantInvite` for a new salon owner.
   *
   * Returns the same `{ success, id?, error? }` shape as `sendEmail`
   * so the caller can fall back to displaying the magic link in the
   * admin UI when delivery fails.
   */
  async sendTenantInvite(data: {
    to: string;
    tenantName: string;
    firstName: string | null;
    inviteLink: string;
    expiresAt: Date;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }

    const greeting = data.firstName ? `Hola ${this.escapeHtml(data.firstName)},` : "Hola,";
    const expiresInDays = Math.max(
      1,
      Math.ceil(
        (data.expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000),
      ),
    );
    const subject = `Tu invitación a KiraRoom para ${data.tenantName}`;

    const html = `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
          <tr>
            <td>
              <div style="font-size:24px;font-weight:700;color:#0f172a;margin-bottom:8px;">KiraRoom</div>
              <p style="font-size:14px;color:#64748b;margin:0 0 24px 0;">Invitación para gestionar tu salón</p>

              <p style="font-size:16px;line-height:1.6;margin:0 0 16px 0;">${greeting}</p>

              <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
                Has sido invitado/a a configurar <strong>${this.escapeHtml(data.tenantName)}</strong>
                en KiraRoom, la plataforma SaaS de gestión para salones de belleza en España.
              </p>

              <p style="font-size:15px;line-height:1.6;margin:0 0 24px 0;">
                Para crear tu cuenta y empezar tu prueba gratuita de 14 días,
                haz clic en el siguiente botón. Tendrás ${expiresInDays} día(s)
                para hacerlo.
              </p>

              <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
                <tr>
                  <td style="background:#4f46e5;border-radius:8px;">
                    <a href="${data.inviteLink}"
                       style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">
                      Aceptar invitación
                    </a>
                  </td>
                </tr>
              </table>

              <p style="font-size:13px;color:#64748b;line-height:1.6;margin:0 0 8px 0;">
                Si el botón no funciona, copia y pega este enlace en tu navegador:
              </p>
              <p style="font-size:12px;color:#94a3b8;word-break:break-all;background:#f1f5f9;padding:12px;border-radius:6px;margin:0 0 24px 0;">
                ${data.inviteLink}
              </p>

              <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">

              <p style="font-size:12px;color:#94a3b8;line-height:1.5;margin:0;">
                Si no esperabas este correo, puedes ignorarlo de forma segura.
                Nadie podrá crear una cuenta en tu nombre sin tu confirmación.
              </p>
            </td>
          </tr>
        </table>
        <p style="font-size:11px;color:#94a3b8;margin:16px 0 0 0;">
          © ${new Date().getFullYear()} KiraRoom SaaS · España
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

    const text = [
      data.firstName ? `Hola ${data.firstName},` : "Hola,",
      ``,
      `Has sido invitado/a a configurar ${data.tenantName} en KiraRoom.`,
      `Para crear tu cuenta y empezar tu prueba gratuita de 14 días:`,
      data.inviteLink,
      ``,
      `El enlace caduca en ${expiresInDays} día(s).`,
      ``,
      `Si no esperabas este correo, puedes ignorarlo de forma segura.`,
    ].join("\n");

    return this.sendEmail({
      to: data.to,
      subject,
      html,
      text,
    });
  }

  // ==================== Sprint 2 / 2.3 — transactional templates ====================
  //
  // The 4 templates below are the canonical lifecycle emails sent by
  // the SaaS core. Every one of them:
  //   - is in Spanish (the customer's language),
  //   - has a plain-text fallback for clients that strip HTML,
  //   - auto-attaches a `List-Unsubscribe` header per RFC 8058,
  //   - routes through the standard `sendEmail` so the redactor in
  //     `logger.config.ts` strips query-string PII from pino logs.
  //
  // Bounce handling: the Resend webhook (`email-campaigns/
  // resend-events.service.ts`) stamps `User.emailBouncedAt` on a permanent
  // bounce; future transactional sends check it and
  // short-circuit. See `shouldSkipBouncedUser` below.

  /**
   * To the salon's owner and admins (audit 7 D12): a client booked online
   * (salon page, widget, virtual receptionist) or cancelled her appointment
   * herself, with a link to it in the panel. Each user can turn these off
   * in Ajustes > Seguridad (SALON_BOOKING_ALERT, salon-booking-alerts.ts).
   */
  async sendSalonBookingAlert(data: {
    to: string;
    kind: "booked" | "cancelled";
    tenantName: string;
    clientName: string;
    serviceName: string | null;
    professionalName: string | null;
    /** The salon's calendar day, YYYY-MM-DD. */
    date: string;
    time: string | null;
    appointmentUrl: string;
    settingsUrl: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }
    const booked = data.kind === "booked";
    const when = `${displayDate(data.date)}${data.time ? ` a las ${data.time}` : ""}`;
    const what = [data.serviceName, data.professionalName ? `con ${data.professionalName}` : null].filter(Boolean).join(" ");
    const subject = booked
      ? `Nueva reserva online: ${data.clientName}, ${when}`
      : `${data.clientName} ha anulado su cita del ${when}`;
    const lead = booked
      ? `<strong>${this.escapeHtml(data.clientName)}</strong> ha reservado online en <strong>${this.escapeHtml(data.tenantName)}</strong>.`
      : `<strong>${this.escapeHtml(data.clientName)}</strong> ha anulado su cita en <strong>${this.escapeHtml(data.tenantName)}</strong> desde el enlace del email.`;
    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;color:#0f172a;margin-bottom:16px;">KiraRoom</div>
          <p style="font-size:15px;line-height:1.6;margin:0 0 12px 0;">${lead}</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 24px 0;">
            ${what ? `${this.escapeHtml(what)}<br>` : ""}<strong>${this.escapeHtml(when)}</strong>
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
            <tr><td style="background:#4f46e5;border-radius:8px;">
              <a href="${this.escapeHtml(data.appointmentUrl)}"
                 style="display:inline-block;padding:12px 24px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">
                Ver la cita
              </a>
            </td></tr>
          </table>
          <p style="font-size:12px;color:#64748b;line-height:1.5;margin:0;">
            Te llega porque diriges o administras el salón. Puedes dejar de recibir estos avisos en
            <a href="${this.escapeHtml(data.settingsUrl)}" style="color:#64748b;">Ajustes &gt; Seguridad</a>.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();
    const text = [
      booked
        ? `${data.clientName} ha reservado online en ${data.tenantName}.`
        : `${data.clientName} ha anulado su cita en ${data.tenantName} desde el enlace del email.`,
      what,
      when,
      "",
      `Ver la cita: ${data.appointmentUrl}`,
      "",
      `Puedes dejar de recibir estos avisos en Ajustes > Seguridad: ${data.settingsUrl}`,
    ].join("\n");
    return this.sendEmail({ to: data.to, subject, html, text });
  }

  /**
   * The layout of KiraRoom's emails to a salon during its trial (the day-2
   * reminder and the day 1, 4 and 7 emails): a greeting, the body, one
   * button and an optional small footer. `body` and `footer` are this
   * file's own HTML with every value already escaped; the button's label
   * is ours and its URL is escaped here.
   */
  private trialEmailHtml(parts: {
    firstName: string | null;
    body: string;
    button: { label: string; url: string };
    footer?: string;
  }): string {
    const hello = parts.firstName ? `Hola, ${this.escapeHtml(parts.firstName)}:` : "Hola:";
    return `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;color:#0f172a;margin-bottom:16px;">KiraRoom</div>
          <p style="font-size:15px;line-height:1.6;margin:0 0 12px 0;">${hello}</p>
          ${parts.body}
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:8px 0 24px 0;">
            <tr><td style="background:#4f46e5;border-radius:8px;">
              <a href="${this.escapeHtml(parts.button.url)}" style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">${parts.button.label}</a>
            </td></tr>
          </table>
          ${parts.footer ? `<p style="font-size:12px;color:#64748b;line-height:1.5;margin:0;">${parts.footer}</p>` : ""}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();
  }

  /** The footer of KiraRoom's tips during the trial, with the one-click unsubscribe. */
  private tipsFooterHtml(unsubscribeUrl: string): string {
    return `${TRIAL_TIPS_FOOTER}
            <a href="${this.escapeHtml(unsubscribeUrl)}" style="color:#64748b;">No quiero recibir consejos de KiraRoom</a>.`;
  }

  private tipsFooterText(unsubscribeUrl: string): string[] {
    return [TRIAL_TIPS_FOOTER, `No quiero recibir consejos de KiraRoom: ${unsubscribeUrl}`];
  }

  private static readonly P = `style="font-size:15px;line-height:1.6;margin:0 0 12px 0;"`;

  /**
   * Day 2 after signup, to the owner, when a mandatory onboarding step is
   * still missing (audit 7 D17, OnboardingNudgeService): what is missing,
   * and one button to the panel, where the setup opens at the right step.
   * A tip from KiraRoom, so it carries an unsubscribe link and the RFC 8058
   * one-click headers.
   */
  async sendOnboardingReminder(data: {
    to: string;
    firstName: string | null;
    tenantName: string;
    missing: Array<{ label: string }>;
    /** The panel (/dashboard): the setup screen opens there at the missing step. */
    continueUrl: string;
    unsubscribeUrl: string;
    headers: Record<string, string>;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }
    const one = data.missing.length === 1;
    const subject = one
      ? `Te falta un paso para recibir reservas en ${data.tenantName}`
      : `Te faltan ${data.missing.length} pasos para recibir reservas en ${data.tenantName}`;
    const items = data.missing
      .map((m) => `<li style="margin:0 0 8px 0;font-weight:600;">${this.escapeHtml(m.label)}</li>`)
      .join("");
    const P = EmailService.P;
    const html = this.trialEmailHtml({
      firstName: data.firstName,
      body: `
          <p ${P}>
            Para que tus clientas puedan reservar en <strong>${this.escapeHtml(data.tenantName)}</strong>, ${one ? "te falta esto" : "te falta lo siguiente"}:
          </p>
          <ul style="font-size:15px;line-height:1.6;margin:0 0 20px 0;padding-left:20px;">${items}</ul>
          <p ${P}>Son unos minutos. Si te atascas, responde a este email y te ayudamos.</p>`,
      button: { label: "Terminar la configuración", url: data.continueUrl },
      footer: this.tipsFooterHtml(data.unsubscribeUrl),
    });
    const text = [
      data.firstName ? `Hola, ${data.firstName}:` : "Hola:",
      "",
      `Para que tus clientas puedan reservar en ${data.tenantName}, ${one ? "te falta esto" : "te falta lo siguiente"}:`,
      ...data.missing.map((m) => `- ${m.label}`),
      "",
      `Terminar la configuración: ${data.continueUrl}`,
      "",
      "Son unos minutos. Si te atascas, responde a este email y te ayudamos.",
      "",
      ...this.tipsFooterText(data.unsubscribeUrl),
    ].join("\n");
    return this.sendEmail({ to: data.to, subject, html, text, headers: data.headers });
  }

  /**
   * Day 1 of the trial (TrialLifecycleEmailsService), when the owner has not
   * confirmed her email yet: a fresh verification link (the welcome one
   * lasts 48 hours) and what confirming turns on. About the account, not a
   * tip: no unsubscribe. The address is not confirmed, so the subject
   * carries no text the person signing up typed (S7).
   */
  async sendVerifyEmailReminder(data: {
    to: string;
    firstName: string | null;
    tenantName: string;
    verifyUrl: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }
    const subject = "Confirma tu correo para activarlo todo en KiraRoom";
    const P = EmailService.P;
    const html = this.trialEmailHtml({
      firstName: data.firstName,
      body: `
          <p ${P}>
            Todavía no has confirmado el correo con el que creaste <strong>${this.escapeHtml(data.tenantName)}</strong> en KiraRoom.
          </p>
          <p ${P}>${VERIFY_UNLOCKS}</p>`,
      button: { label: "Confirmar mi correo", url: data.verifyUrl },
      footer: "El enlace caduca en 48 horas. Si no has creado tú esta cuenta, puedes ignorar este correo.",
    });
    const text = [
      data.firstName ? `Hola, ${data.firstName}:` : "Hola:",
      "",
      `Todavía no has confirmado el correo con el que creaste ${data.tenantName} en KiraRoom.`,
      VERIFY_UNLOCKS,
      "",
      `Confirmar mi correo: ${data.verifyUrl}`,
      "",
      "El enlace caduca en 48 horas. Si no has creado tú esta cuenta, puedes ignorar este correo.",
    ].join("\n");
    return this.sendEmail({ to: data.to, subject, html, text });
  }

  /**
   * Day 4 of the trial (TrialLifecycleEmailsService): the setup is done but
   * the booking link has not been shared. The link, three places to put it
   * and a button to Compartir. A tip: unsubscribe link and one-click headers.
   */
  async sendShareLinkTip(data: {
    to: string;
    firstName: string | null;
    tenantName: string;
    bookingUrl: string;
    shareUrl: string;
    unsubscribeUrl: string;
    headers: Record<string, string>;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }
    const subject = "Comparte tu enlace y recibe tu primera reserva";
    const P = EmailService.P;
    const html = this.trialEmailHtml({
      firstName: data.firstName,
      body: `
          <p ${P}>
            <strong>${this.escapeHtml(data.tenantName)}</strong> ya puede recibir reservas online. Este es tu enlace:
          </p>
          <p style="font-size:14px;word-break:break-all;background:#f1f5f9;padding:12px;border-radius:6px;margin:0 0 16px 0;">
            <a href="${this.escapeHtml(data.bookingUrl)}" style="color:#4f46e5;font-weight:600;">${this.escapeHtml(data.bookingUrl)}</a>
          </p>
          <p ${P}>Ponlo donde tus clientas ya te buscan:</p>
          <ul style="font-size:15px;line-height:1.6;margin:0 0 20px 0;padding-left:20px;">
            ${SHARE_PLACES.map((s) => `<li style="margin:0 0 8px 0;">${s}</li>`).join("")}
          </ul>`,
      button: { label: "Ver mi enlace y mi QR", url: data.shareUrl },
      footer: this.tipsFooterHtml(data.unsubscribeUrl),
    });
    const text = [
      data.firstName ? `Hola, ${data.firstName}:` : "Hola:",
      "",
      `${data.tenantName} ya puede recibir reservas online. Este es tu enlace:`,
      data.bookingUrl,
      "",
      "Ponlo donde tus clientas ya te buscan:",
      ...SHARE_PLACES.map((s) => `- ${s}`),
      "",
      `Ver mi enlace y mi QR: ${data.shareUrl}`,
      "",
      ...this.tipsFooterText(data.unsubscribeUrl),
    ].join("\n");
    return this.sendEmail({ to: data.to, subject, html, text, headers: data.headers });
  }

  /**
   * Day 7 of the trial (TrialLifecycleEmailsService): no client has booked
   * yet. Three practical tips, the test booking, and a button to Compartir.
   * A tip: unsubscribe link and one-click headers.
   */
  async sendFirstBookingTips(data: {
    to: string;
    firstName: string | null;
    tenantName: string;
    shareUrl: string;
    testBookingUrl: string;
    unsubscribeUrl: string;
    headers: Record<string, string>;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }
    const subject = "¿Aún sin reservas? Así llega la primera";
    const P = EmailService.P;
    const html = this.trialEmailHtml({
      firstName: data.firstName,
      body: `
          <p ${P}>
            Todavía no ha llegado ninguna reserva online a <strong>${this.escapeHtml(data.tenantName)}</strong>. Es normal al principio, y esto ayuda mucho:
          </p>
          <ol style="font-size:15px;line-height:1.6;margin:0 0 16px 0;padding-left:20px;">
            ${FIRST_BOOKING_TIPS.map((s) => `<li style="margin:0 0 8px 0;">${s}</li>`).join("")}
          </ol>
          <p ${P}>
            ¿Quieres ver lo que ve tu clienta? <a href="${this.escapeHtml(data.testBookingUrl)}" style="color:#4f46e5;font-weight:600;">Haz una reserva de prueba</a>: no cuenta como cita y se borra sola al día siguiente.
          </p>`,
      button: { label: "Compartir mi enlace", url: data.shareUrl },
      footer: this.tipsFooterHtml(data.unsubscribeUrl),
    });
    const text = [
      data.firstName ? `Hola, ${data.firstName}:` : "Hola:",
      "",
      `Todavía no ha llegado ninguna reserva online a ${data.tenantName}. Es normal al principio, y esto ayuda mucho:`,
      ...FIRST_BOOKING_TIPS.map((s, i) => `${i + 1}. ${s}`),
      "",
      `¿Quieres ver lo que ve tu clienta? Haz una reserva de prueba: ${data.testBookingUrl}`,
      "No cuenta como cita y se borra sola al día siguiente.",
      "",
      `Compartir mi enlace: ${data.shareUrl}`,
      "",
      ...this.tipsFooterText(data.unsubscribeUrl),
    ].join("\n");
    return this.sendEmail({ to: data.to, subject, html, text, headers: data.headers });
  }

  /**
   * T-3 / T-1 warning that the free trial is about to end.
   * Sent by `TrialExpiryScheduler` (new in 2.3) once per trial window.
   */
  async sendTrialExpiry(data: {
    to: string;
    tenantName: string;
    daysLeft: 3 | 1;
    trialEnd: Date;
    upgradeUrl: string;
    /** Length of this salon's trial; the console can create trials other than 14 days. */
    trialDays?: number;
    /** The salon's time zone, so a trial ending near midnight shows its own day. */
    timeZone?: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }

    const subject =
      data.daysLeft === 1
        ? `Mañana termina tu prueba gratuita en KiraRoom`
        : `Tu prueba gratuita en KiraRoom termina en ${data.daysLeft} días`;

    let formattedDate: string;
    try {
      formattedDate = formatLongDateEs(data.trialEnd, data.timeZone || "Europe/Madrid");
    } catch {
      // An unknown time zone name: fall back to Madrid.
      formattedDate = formatLongDateEs(data.trialEnd);
    }
    const trialLength =
      data.trialDays && data.trialDays > 0
        ? data.trialDays === 1
          ? "1 día"
          : `${data.trialDays} días`
        : null;

    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;color:#0f172a;margin-bottom:8px;">KiraRoom</div>
          <p style="font-size:14px;color:#64748b;margin:0 0 24px 0;">Tu prueba gratuita está a punto de terminar</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            Hola,
          </p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            Tu prueba gratuita${trialLength ? ` de <strong>${trialLength}</strong>` : ""} de KiraRoom para
            <strong>${this.escapeHtml(data.tenantName)}</strong> termina el
            <strong>${formattedDate}</strong>.
            ${data.daysLeft === 1
              ? `Después tendrás ${TRIAL_GRACE_DAYS} días de margen para elegir plan; pasados esos días, tu cuenta pasará a modo lectura.`
              : `Te quedan ${data.daysLeft} días. Después tendrás ${TRIAL_GRACE_DAYS} días de margen para elegir plan; pasados esos días, tu cuenta pasará a modo lectura.`
            }
          </p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            Para no perder el acceso a tus citas, clientes y datos fiscales,
            añade un método de pago antes de esa fecha.
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
            <tr><td style="background:#4f46e5;border-radius:8px;">
              <a href="${data.upgradeUrl}"
                 style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">
                Activar mi suscripción
              </a>
            </td></tr>
          </table>
          <p style="font-size:13px;color:#64748b;line-height:1.5;margin:0;">
            Si tienes cualquier duda sobre qué plan encaja con tu salón,
            responde a este correo y te ayudamos.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();

    const text = [
      `Tu prueba gratuita de KiraRoom termina ${data.daysLeft === 1 ? "mañana" : `en ${data.daysLeft} días`}.`,
      `Fecha de fin: ${formattedDate}.`,
      ``,
      `Después tendrás ${TRIAL_GRACE_DAYS} días de margen para elegir plan; pasados esos días, tu cuenta pasará a modo lectura.`,
      `Para no perder el acceso a tus citas, clientes y datos fiscales, añade un método de pago:`,
      data.upgradeUrl,
    ].join("\n");

    return this.sendEmail({
      to: data.to,
      subject,
      html,
      text,
    });
  }

  /**
   * The trial has ended without a plan and its margin (TRIAL_GRACE_DAYS)
   * starts: sent once, in the first hours after `trialEnd`, by
   * TrialExpiryScheduler.sendGraceNotices. Everything keeps working until
   * `accessUntil`; then the account goes read-only.
   */
  async sendTrialGraceStarted(data: {
    to: string;
    firstName?: string | null;
    tenantName: string;
    trialEnd: Date;
    accessUntil: Date;
    billingUrl: string;
    timeZone?: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }
    const P = EmailService.P;
    const ended = this.longDateIn(data.trialEnd, data.timeZone);
    const until = this.longDateTimeIn(data.accessUntil, data.timeZone);
    const subject = `Tu prueba ha terminado: tienes ${TRIAL_GRACE_DAYS} días para elegir plan`;
    const lines = [
      `La prueba gratuita de KiraRoom para ${data.tenantName} terminó el ${ended}.`,
      `Hasta el ${until} todo sigue funcionando como hasta ahora, y la página del salón sigue aceptando reservas.`,
      "Después, si no has elegido un plan, tu cuenta pasará a modo lectura: podrás consultar y exportar tus datos, pero no crear ni cambiar citas, y tu página dejará de aceptar reservas.",
    ];
    const html = this.trialEmailHtml({
      firstName: data.firstName ?? null,
      body: `
          <p ${P}>La prueba gratuita de KiraRoom para <strong>${this.escapeHtml(data.tenantName)}</strong> terminó el <strong>${ended}</strong>.</p>
          <p ${P}>Hasta el <strong>${until}</strong> todo sigue funcionando como hasta ahora, y la página del salón sigue aceptando reservas.</p>
          <p ${P}>${lines[2]}</p>`,
      button: { label: "Elegir plan", url: data.billingUrl },
      footer: "Si tienes cualquier duda sobre qué plan encaja con tu salón, responde a este correo y te ayudamos.",
    });
    const text = [
      data.firstName ? `Hola, ${data.firstName}:` : "Hola:",
      "",
      ...lines,
      "",
      `Elegir plan: ${data.billingUrl}`,
    ].join("\n");
    return this.sendEmail({ to: data.to, subject, html, text });
  }

  /**
   * The last day of the margin after the trial (TRIAL_GRACE_DAYS): about 24
   * hours before the account goes read-only, once, by
   * TrialExpiryScheduler.sendGraceNotices.
   */
  async sendTrialGraceLastDay(data: {
    to: string;
    firstName?: string | null;
    tenantName: string;
    accessUntil: Date;
    billingUrl: string;
    timeZone?: string;
    now?: Date;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }
    const P = EmailService.P;
    const until = this.longDateTimeIn(data.accessUntil, data.timeZone);
    // Sent up to 24 hours before: "mañana" unless the end falls on the
    // salon's same calendar day (a margin ending late at night).
    const sameDay = this.dayKeyIn(data.accessUntil, data.timeZone) === this.dayKeyIn(data.now ?? new Date(), data.timeZone);
    const subject = sameDay ? "Hoy tu cuenta pasa a modo lectura" : "Mañana tu cuenta pasa a modo lectura";
    const lines = [
      `Es el último día de margen para elegir un plan para ${data.tenantName}.`,
      `El ${until} tu cuenta pasará a modo lectura: podrás consultar y exportar tus datos, pero no crear ni cambiar citas, y la página del salón dejará de aceptar reservas.`,
      "Si eliges un plan antes, todo sigue igual, sin perder nada.",
    ];
    const html = this.trialEmailHtml({
      firstName: data.firstName ?? null,
      body: `
          <p ${P}>Es el último día de margen para elegir un plan para <strong>${this.escapeHtml(data.tenantName)}</strong>.</p>
          <p ${P}>El <strong>${until}</strong> tu cuenta pasará a modo lectura: podrás consultar y exportar tus datos, pero no crear ni cambiar citas, y la página del salón dejará de aceptar reservas.</p>
          <p ${P}>${lines[2]}</p>`,
      button: { label: "Elegir plan", url: data.billingUrl },
      footer: "Si tienes cualquier duda sobre qué plan encaja con tu salón, responde a este correo y te ayudamos.",
    });
    const text = [
      data.firstName ? `Hola, ${data.firstName}:` : "Hola:",
      "",
      ...lines,
      "",
      `Elegir plan: ${data.billingUrl}`,
    ].join("\n");
    return this.sendEmail({ to: data.to, subject, html, text });
  }

  /** "2026-12-13": the calendar day of an instant in the salon's zone (Madrid when unknown or invalid). */
  private dayKeyIn(date: Date, timeZone?: string): string {
    const key = (zone: string) => date.toLocaleDateString("en-CA", { timeZone: zone });
    try {
      return key(timeZone || "Europe/Madrid");
    } catch {
      return key("Europe/Madrid");
    }
  }

  /** "13 de diciembre de 2026" in the salon's zone (Madrid when unknown or invalid). */
  private longDateIn(date: Date, timeZone?: string): string {
    try {
      return formatLongDateEs(date, timeZone || "Europe/Madrid");
    } catch {
      return formatLongDateEs(date);
    }
  }

  /** "13 de diciembre de 2026 a las 15:32" in the salon's zone (Madrid when unknown or invalid). */
  private longDateTimeIn(date: Date, timeZone?: string): string {
    const at = (zone: string) =>
      `${formatLongDateEs(date, zone)} a las ${date.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: zone })}`;
    try {
      return at(timeZone || "Europe/Madrid");
    } catch {
      return at("Europe/Madrid");
    }
  }

  /**
   * Stripe `invoice.payment_failed` notification. Sent when a recurring
   * charge fails; the SaaS admin then has 7 days to update the card
   * before Workstream 2.2 flips status to `suspended`.
   */
  async sendPaymentFailed(data: {
    to: string;
    tenantName: string;
    amount: number;
    currency: string;
    retryDate?: Date;
    updatePaymentUrl: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }

    const subject = `No hemos podido cobrar tu suscripción de KiraRoom`;
    const formattedAmount = new Intl.NumberFormat("es-ES", {
      style: "currency",
      currency: data.currency,
    }).format(data.amount);

    const formattedRetry = data.retryDate
      ? data.retryDate.toLocaleDateString("es-ES", {
          day: "2-digit",
          month: "long",
        })
      : null;

    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;color:#dc2626;margin-bottom:8px;">⚠️ Pago fallido</div>
          <p style="font-size:14px;color:#64748b;margin:0 0 24px 0;">No pudimos cobrar tu suscripción</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            Hola,
          </p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            El cargo de <strong>${formattedAmount}</strong> correspondiente a tu
            suscripción de KiraRoom para <strong>${this.escapeHtml(data.tenantName)}</strong>
            no se ha podido procesar (tarjeta caducada, fondos insuficientes, etc.).
          </p>
          ${formattedRetry
            ? `<p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
                 Stripe volverá a intentarlo automáticamente el
                 <strong>${formattedRetry}</strong>. Si quieres actualizar tu método
                 de pago ahora, usa el botón de abajo.
               </p>`
            : `<p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
                 Actualiza tu método de pago cuanto antes para evitar la suspensión del servicio.
               </p>`
          }
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
            <tr><td style="background:#dc2626;border-radius:8px;">
              <a href="${data.updatePaymentUrl}"
                 style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">
                Actualizar método de pago
              </a>
            </td></tr>
          </table>
          <p style="font-size:12px;color:#94a3b8;line-height:1.5;margin:0;">
            Si tu suscripción entra en mora durante 7 días, pasaremos la cuenta
            a modo lectura para no acumular cargos adicionales.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();

    const text = [
      `No hemos podido cobrar tu suscripción de KiraRoom.`,
      `Importe: ${formattedAmount}.`,
      formattedRetry
        ? `Stripe volverá a intentarlo el ${formattedRetry}.`
        : "Actualiza tu método de pago cuanto antes.",
      ``,
      `Actualizar método de pago:`,
      data.updatePaymentUrl,
    ].join("\n");

    return this.sendEmail({
      to: data.to,
      subject,
      html,
      text,
    });
  }

  /**
   * Confirmation sent to the person who filed a bug report. The
   * original report is forwarded to the founder in
   * `BugReportService.submit`; this is just an acknowledgement with
   * the tracking id so the reporter can reference it later.
   */
  async sendBugReportAck(data: {
    to: string;
    reportId: string;
    subject: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }

    const shortId = data.reportId.slice(0, 8);
    // The reporter's own words, cut short: this goes out from the KiraRoom domain.
    const excerpt = bugReportExcerpt(data.subject);
    const subject = `Hemos recibido tu reporte (${shortId})`;
    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;color:#0f172a;margin-bottom:8px;">KiraRoom</div>
          <p style="font-size:14px;color:#64748b;margin:0 0 24px 0;">Recibido · te responderemos en 2-3 días laborables</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">Hola,</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            Hemos recibido tu reporte: <em>${this.escapeHtml(excerpt)}</em>.
          </p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            Te responderemos en 2-3 días laborables.
            Si necesitamos más información te responderemos a este mismo correo.
          </p>
          <p style="font-size:13px;color:#94a3b8;background:#f1f5f9;padding:12px;border-radius:6px;margin:0;">
            Identificador de seguimiento: <strong>${shortId}</strong>
            (referencia este código si vuelves a escribirnos)
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();

    const text = [
      `Hemos recibido tu reporte: "${excerpt}".`,
      `Te responderemos en 2-3 días laborables.`,
      ``,
      `Identificador de seguimiento: ${shortId}`,
    ].join("\n");

    return this.sendEmail({
      to: data.to,
      subject,
      html,
      text,
    });
  }

  /**
   * Final-stage payment-failed notification. Sent by
   * `GracePeriodScheduler` when the 7-day grace period expires and
   * the tenant flips from `past_due` to `suspended`. Tone is
   * sympathetic but explicit: the account is now read-only, exports
   * remain available, reactivation requires updating the payment
   * method and Stripe confirming a successful charge.
   */
  async sendAccountSuspended(data: {
    to: string;
    tenantName: string;
    gracePeriodEndsAt: Date;
    /** End of the read-only window: what the email promises to keep. */
    readOnlyUntil: Date;
    updatePaymentUrl: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }

    const subject = `Hemos suspendido tu cuenta de KiraRoom`;
    const formattedDate = formatLongDateEs(data.gracePeriodEndsAt);
    const keep = retentionSentence(data.readOnlyUntil);

    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;color:#dc2626;margin-bottom:8px;">Cuenta suspendida</div>
          <p style="font-size:14px;color:#64748b;margin:0 0 24px 0;">Tu suscripción lleva más de 7 días sin poder cobrarse</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">Hola,</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            No hemos podido procesar el cargo de tu suscripción de
            KiraRoom para <strong>${this.escapeHtml(data.tenantName)}</strong>,
            y el plazo para actualizar el pago terminó el <strong>${formattedDate}</strong>.
            Tu cuenta ha pasado a modo lectura.
          </p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            <strong>¿Qué significa esto?</strong> Puedes iniciar sesión, consultar
            y exportar tus datos y los de tus clientas, pero no podrás emitir facturas
            nuevas, registrar citas, ni modificar información, y tu página no
            acepta reservas hasta que actualices tu método de pago.
          </p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 24px 0;">
            ${this.escapeHtml(keep)}
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
            <tr><td style="background:#4f46e5;border-radius:8px;">
              <a href="${data.updatePaymentUrl}"
                 style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">
                Reactivar mi suscripción
              </a>
            </td></tr>
          </table>
          <p style="font-size:12px;color:#94a3b8;line-height:1.5;margin:0;">
            Si estás teniendo problemas con el cargo, responde a este correo
            y te ayudamos a resolverlo antes de perder el acceso a tus datos.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();

    const text = [
      `Hemos suspendido tu cuenta de KiraRoom.`,
      ``,
      `No pudimos procesar el cargo de tu suscripción y el plazo para`,
      `actualizar el pago terminó el ${formattedDate}. Tu cuenta ha pasado a modo lectura:`,
      `puedes consultar y exportar tus datos, pero no emitir facturas, registrar citas`,
      `ni modificar información, y tu página no acepta reservas, hasta actualizar tu método de pago.`,
      ``,
      keep,
      ``,
      `Reactivar:`,
      data.updatePaymentUrl,
    ].join("\n");

    return this.sendEmail({
      to: data.to,
      subject,
      html,
      text,
    });
  }

  /**
   * Sent the day an account becomes read-only without a failed payment:
   * the trial ended without a plan (`BillingScheduler.expireTrials`) or the
   * subscription was cancelled, from the dashboard or in Stripe. The
   * suspended case has its own email above. Says what still works, until
   * when the data is kept, and links back to Billing.
   */
  async sendAccountReadOnly(data: {
    to: string;
    tenantName: string;
    /**
     * deletion_requested: the owner asked to delete the salon (Ajustes > Seguridad).
     * platform_cancelled: KiraRoom ended the subscription from the console ("Suspender", audit 8 D4).
     * courtesy_ended: the courtesy period KiraRoom gave has ended (audit 8 D6).
     */
    reason: "trial_ended" | "cancelled" | "deletion_requested" | "platform_cancelled" | "courtesy_ended";
    readOnlyUntil: Date;
    billingUrl: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }

    const trial = data.reason === "trial_ended";
    const deletion = data.reason === "deletion_requested";
    const platform = data.reason === "platform_cancelled";
    const courtesy = data.reason === "courtesy_ended";
    const subject = trial
      ? `Tu prueba de KiraRoom ha terminado: tu cuenta está en modo lectura`
      : deletion
        ? `Hemos recibido tu petición para borrar tu salón de KiraRoom`
        : platform
          ? `KiraRoom ha dado de baja la suscripción de tu salón`
          : courtesy
            ? `Tu período de cortesía en KiraRoom ha terminado: tu cuenta está en modo lectura`
            : `Hemos cancelado tu suscripción de KiraRoom`;
    const heading = trial
      ? "Tu prueba gratuita ha terminado"
      : deletion
        ? "Borrado del salón solicitado"
        : platform
          ? "Suscripción dada de baja"
          : courtesy
            ? "Fin del período de cortesía"
            : "Suscripción cancelada";
    const lead = trial
      ? `Tu prueba gratuita y los ${TRIAL_GRACE_DAYS} días de margen han terminado sin un plan elegido, así que tu cuenta ha pasado a modo lectura.`
      : deletion
        ? "Has pedido borrar tu salón. Tu cuenta ha pasado a modo lectura y no se te volverá a cobrar."
        : platform
          ? "Hemos dado de baja la suscripción de tu salón en KiraRoom. Tu cuenta ha pasado a modo lectura y no se te volverá a cobrar."
          : courtesy
            ? "El período de cortesía que te dimos ha terminado, así que tu cuenta ha pasado a modo lectura."
            : "Tu suscripción está cancelada y tu cuenta ha pasado a modo lectura. No se te volverá a cobrar.";
    const cta = trial || courtesy ? "Elegir un plan" : deletion ? "Anular el borrado" : "Reactivar mi suscripción";
    const meaning =
      "Puedes iniciar sesión, consultar y exportar tus datos y los de tus clientas, " +
      "pero no crear ni cambiar citas, clientas ni servicios, y tu página no acepta reservas.";
    const keep = trial || courtesy
      ? `${retentionSentence(data.readOnlyUntil)} Si eliges un plan antes, sigues donde lo dejaste, sin perder nada.`
      : deletion
        ? `${retentionSentence(data.readOnlyUntil)} Hasta entonces puedes anular el borrado desde Ajustes > Seguridad.`
        : `${retentionSentence(data.readOnlyUntil)} Si reactivas la suscripción antes, sigues donde lo dejaste, sin perder nada.`;

    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;color:#0f172a;margin-bottom:8px;">KiraRoom</div>
          <p style="font-size:14px;color:#64748b;margin:0 0 24px 0;">${heading}</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">Hola,</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            ${lead} Cuenta: <strong>${this.escapeHtml(data.tenantName)}</strong>.
          </p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            <strong>¿Qué significa esto?</strong> ${meaning}
          </p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 24px 0;">
            ${keep}
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
            <tr><td style="background:#4f46e5;border-radius:8px;">
              <a href="${data.billingUrl}"
                 style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">
                ${cta}
              </a>
            </td></tr>
          </table>
          <p style="font-size:13px;color:#64748b;line-height:1.5;margin:0;">
            Si tienes cualquier duda sobre qué plan encaja con tu salón,
            responde a este correo y te ayudamos.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();

    const text = [
      `${heading}.`,
      ``,
      `${lead} Cuenta: ${data.tenantName}.`,
      ``,
      meaning,
      ``,
      keep,
      ``,
      `${cta}:`,
      data.billingUrl,
    ].join("\n");

    return this.sendEmail({
      to: data.to,
      subject,
      html,
      text,
    });
  }

  /**
   * 7 days before a read-only salon's data is anonymised (audit 7 D7,
   * saas/retention/salon-retention.scheduler.ts): what will go, what stays,
   * and that exporting or choosing a plan before then keeps everything.
   */
  async sendAnonymizationWarning(data: {
    to: string;
    tenantName: string;
    anonymizeOn: Date;
    /** Ajustes > Seguridad (exports) or Facturación. */
    exportUrl: string;
    billingUrl: string;
    /**
     * The salon was deleted from the console (audit 8 D3): its team cannot
     * sign in, so no links; a copy is asked for by email.
     */
    deleted?: boolean;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }
    const day = formatLongDateEs(data.anonymizeOn);
    const subject = `El ${day} se anonimizan los datos de ${data.tenantName} en KiraRoom`;
    const lines = [
      `El ${day} anonimizaremos los datos personales de tu salón en KiraRoom: las fichas de tus clientas, sus citas y conversaciones, y los datos de tu equipo.`,
      "Las facturas emitidas se conservan, como exige la ley.",
      data.deleted
        ? "Tu salón se dio de baja en KiraRoom. Si necesitas una copia de tus datos antes de esa fecha, o crees que es un error, escríbenos a info@kiraroom.com."
        : "Si quieres guardar una copia, expórtala antes de esa fecha. Si quieres seguir usando KiraRoom, elige un plan antes y no perderás nada.",
    ];
    const e = (v: unknown) => this.escapeHtml(v);
    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;color:#0f172a;margin-bottom:8px;">KiraRoom</div>
          <p style="font-size:14px;color:#64748b;margin:0 0 24px 0;">Aviso: ${e(data.tenantName)}</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">Hola,</p>
          ${lines.map((l) => `<p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">${e(l)}</p>`).join("\n          ")}
          ${
            data.deleted
              ? ""
              : `<p style="font-size:15px;line-height:1.6;margin:0 0 8px 0;">
            <a href="${e(data.exportUrl)}" style="color:#4f46e5;font-weight:600;">Exportar mis datos</a>
            &nbsp;·&nbsp;
            <a href="${e(data.billingUrl)}" style="color:#4f46e5;font-weight:600;">Elegir un plan</a>
          </p>`
          }
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();
    const text = [
      "Hola,",
      "",
      ...lines,
      ...(data.deleted ? [] : ["", `Exportar mis datos: ${data.exportUrl}`, `Elegir un plan: ${data.billingUrl}`]),
    ].join("\n");
    return this.sendEmail({ to: data.to, subject, html, text });
  }

  /**
   * 3 days before a courtesy period ends (audit 8 D6, CourtesyScheduler):
   * the date, and that choosing a plan before then keeps everything.
   */
  async sendCourtesyEnding(data: {
    to: string;
    tenantName: string;
    endsOn: Date;
    billingUrl: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }
    const day = formatLongDateEs(data.endsOn);
    const subject = `Tu período de cortesía en KiraRoom termina el ${day}`;
    const lines = [
      `El período de cortesía que te dimos en KiraRoom para ${data.tenantName} termina el ${day}.`,
      "Si eliges un plan antes de esa fecha, sigues como hasta ahora, sin perder nada.",
      "Si no, tu cuenta pasará a modo lectura: podrás entrar y exportar tus datos durante 30 días, pero no crear citas ni recibir reservas.",
    ];
    const e = (v: unknown) => this.escapeHtml(v);
    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;color:#0f172a;margin-bottom:8px;">KiraRoom</div>
          <p style="font-size:14px;color:#64748b;margin:0 0 24px 0;">Aviso: ${e(data.tenantName)}</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">Hola,</p>
          ${lines.map((l) => `<p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">${e(l)}</p>`).join("\n          ")}
          <p style="font-size:15px;line-height:1.6;margin:0 0 8px 0;">
            <a href="${e(data.billingUrl)}" style="color:#4f46e5;font-weight:600;">Elegir un plan</a>
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();
    const text = ["Hola,", "", ...lines, "", `Elegir un plan: ${data.billingUrl}`].join("\n");
    return this.sendEmail({ to: data.to, subject, html, text });
  }

  /**
   * Audit 8 D2: KiraRoom support has just opened a session in the salon's
   * panel. To the owner, in Spanish: who, when, the reason typed in the
   * console, and the setting that turns support access off.
   */
  async sendSupportSessionStarted(data: {
    to: string;
    tenantName: string;
    /** The platform owner's name, as the console shows it. */
    supportName: string;
    startedAt: Date;
    endsAt: Date;
    reason: string;
    /** Ajustes > Seguridad, where the setting and the list of sessions are. */
    settingsUrl: string;
    timeZone?: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }
    const timeZone = data.timeZone || "Europe/Madrid";
    const when = (d: Date) =>
      `${formatLongDateEs(d, timeZone)} a las ${d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone })}`;
    const subject = `Soporte de KiraRoom ha entrado en el panel de ${data.tenantName}`;
    const lines = [
      `${data.supportName}, del equipo de soporte de KiraRoom, ha entrado en el panel de tu salón el ${when(data.startedAt)}.`,
      `Motivo: ${data.reason}`,
      `La sesión termina sola, como muy tarde, el ${when(data.endsAt)}. Soporte no puede cambiar tu contraseña, pagar ni cambiar tu plan, tocar tus datos fiscales ni exportar tus clientas.`,
      "Si no lo esperabas, o prefieres que soporte no pueda entrar, desactívalo en Ajustes > Seguridad. Allí ves también las últimas sesiones de soporte.",
    ];
    const e = (v: unknown) => this.escapeHtml(v);
    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;color:#0f172a;margin-bottom:8px;">KiraRoom</div>
          <p style="font-size:14px;color:#64748b;margin:0 0 24px 0;">Aviso de seguridad: ${e(data.tenantName)}</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">Hola,</p>
          ${lines.map((l) => `<p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">${e(l)}</p>`).join("\n          ")}
          <p style="font-size:15px;line-height:1.6;margin:0 0 8px 0;">
            <a href="${e(data.settingsUrl)}" style="color:#4f46e5;font-weight:600;">Ir a Ajustes &gt; Seguridad</a>
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();
    const text = ["Hola,", "", ...lines, "", `Ajustes > Seguridad: ${data.settingsUrl}`].join("\n");
    return this.sendEmail({ to: data.to, subject, html, text });
  }

  /**
   * P2A-receptionist-v2 H-4: sent right after the tenant's first
   * successful Stripe charge for the `multichannel` add-on. Greets
   * the salon owner, points them to the channels wizard, and
   * includes quick links for the two provider-specific docs.
   *
   * Idempotency: `AddOnsService.provisionFromStripe` only invokes
   * this when `status === 'active'` AND the previous status was
   * different, so a duplicate Stripe webhook delivery won't
   * double-send.
   */
  async sendMultichannelActivated(data: {
    to: string;
    tenantName: string;
    ownerName?: string | null;
    channelsWizardUrl: string;
    metaDocsUrl: string;
    telegramDocsUrl: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }

    const firstName = data.ownerName?.split(" ")[0] ?? "";
    const greeting = firstName ? `Hola ${this.escapeHtml(firstName)},` : "Hola,";
    const subject = `Multicanal ya está activo en tu cuenta de KiraRoom`;

    const html = `
      <p>${greeting}</p>
      <p>Confirmamos la activación del <strong>add-on Multicanal</strong>
      en <strong>${this.escapeHtml(data.tenantName)}</strong>. Ya puedes
      conectar Messenger, Instagram y Telegram a tu recepcionista virtual
      para responder a tus clientas en su canal favorito.</p>
      <p><a href="${data.channelsWizardUrl}"
            style="display:inline-block;padding:10px 18px;background:#7c3aed;color:#fff;border-radius:6px;text-decoration:none;font-weight:600;">
        Configurar canales ahora
      </a></p>
      <p style="color:#6b7280;font-size:14px;">
        Esta misma URL está disponible en tu dashboard:
        <strong>Ajustes &rarr; Canales del recepcionista virtual</strong>.
      </p>
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;">
      <p style="font-size:13px;color:#6b7280;">
        Guías paso a paso:
      </p>
      <ul style="font-size:13px;color:#6b7280;">
        <li><a href="${data.metaDocsUrl}">Conectar Facebook Messenger + Instagram</a></li>
        <li><a href="${data.telegramDocsUrl}">Conectar Telegram (BotFather)</a></li>
      </ul>
      <p style="font-size:13px;color:#9ca3af;margin-top:24px;">
        Si tienes cualquier duda, responde a este correo y te ayudamos.
      </p>
    `;

    const text = [
      firstName ? `Hola ${firstName},` : "Hola,",
      "",
      `Confirmamos la activación del add-on Multicanal en ${data.tenantName}.`,
      "Ya puedes conectar Messenger, Instagram y Telegram a tu recepcionista virtual.",
      "",
      `Configurar canales ahora:`,
      data.channelsWizardUrl,
      "",
      "Guias paso a paso:",
      `- Conectar Facebook Messenger + Instagram: ${data.metaDocsUrl}`,
      `- Conectar Telegram (BotFather): ${data.telegramDocsUrl}`,
      "",
      "Si tienes cualquier duda, responde a este correo y te ayudamos.",
    ].join("\n");

    return this.sendEmail({
      to: data.to,
      subject,
      html,
      text,
    });
  }

  /**
   * Returns true if the recipient is a User with `emailBouncedAt` set.
   * Callers should skip the send and log the skip so the operator can
   * clean up the address. Fails open (returns false) if the lookup
   * itself errors — sending is safer than silently dropping.
   */
  private async shouldSkipBouncedUser(to: string): Promise<boolean> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { email: to.toLowerCase() },
        select: { emailBouncedAt: true },
      });
      if (user?.emailBouncedAt) {
        this.logger.warn(
          `Skipping email to ${to}: address bounced at ${user.emailBouncedAt.toISOString()}`,
        );
        return true;
      }
    } catch (err) {
      this.logger.debug(
        `shouldSkipBouncedUser check failed for ${to}: ${(err as Error).message}`,
      );
    }
    return false;
  }

  /**
   * The headers for a send: the caller's own, as given. Emails to the
   * salon's team are service emails (verification, billing, invites) and
   * carry no List-Unsubscribe; the marketing sends to clients add their own
   * signed one-click link (email-unsubscribe.service).
   */
  private buildHeaders(options: EmailOptions): Record<string, string> | undefined {
    const out: Record<string, string> = { ...(options.headers ?? {}) };
    return Object.keys(out).length > 0 ? out : undefined;
  }

  /** HTML escape for interpolating user-controlled strings into emails. */
  private escapeHtml(input: unknown): string {
    return escapeHtml(input);
  }

  /** The `{linkStart}…{linkEnd}` of a sentence that links to `url` in the body of an appointment email. */
  private linkTo(url: string): { linkStart: string; linkEnd: string } {
    return {
      linkStart: `<a href="${this.escapeHtml(url)}" style="color: #7c3aed; font-weight: 600;">`,
      linkEnd: "</a>",
    };
  }

  // ==================== Appointment emails: HTML ====================

  /**
   * The layout the four appointment emails share. Only `rows` values,
   * `previous` and the salon's details come from data, and they are escaped
   * here; the other strings are this file's own copy.
   */
  private appointmentHtml(
    data: AppointmentEmailData,
    parts: {
      title: string;
      banner?: { color: string; text: string };
      intro: string;
      previous?: string;
      card: { title: string; background: string; border: string; titleColor: string; accent: string };
      rows: Array<[string, string | undefined]>;
      closing: string;
      closingColor?: string;
    },
  ): string {
    const e = (v: unknown) => this.escapeHtml(v);
    const rows = parts.rows
      .filter(([, value]) => value !== undefined && value !== "")
      .map(
        ([label, value]) => `
                <tr>
                  <td style="padding: 8px 0; color: #6b7280; font-size: 14px; width: 120px;">${label}:</td>
                  <td style="padding: 8px 0; color: #111827; font-size: 14px; font-weight: 500;">${e(value)}</td>
                </tr>`,
      )
      .join("");
    return `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${parts.title}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f4f4f5; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; padding: 20px;">
    <tr>
      <td style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; text-align: center; border-radius: 12px 12px 0 0;">
        <h1 style="color: #ffffff; margin: 0; font-size: 28px; font-weight: 600;">${e(data.salonName)}</h1>
        <p style="color: rgba(255,255,255,0.9); margin: 10px 0 0 0; font-size: 16px;">${parts.title}</p>
      </td>
    </tr>${
      parts.banner
        ? `
    <tr>
      <td style="background-color: ${parts.banner.color}; padding: 15px; text-align: center;">
        <p style="margin: 0; color: #ffffff; font-size: 16px; font-weight: 600;">⏰ ${parts.banner.text}</p>
      </td>
    </tr>`
        : ""
    }
    <tr>
      <td style="background-color: #ffffff; padding: 40px 30px; border: 1px solid #e5e7eb; border-top: none;">
        <p style="margin: 0 0 20px 0; color: #374151; font-size: 16px; line-height: 1.6;">
          ${t("email.greeting", { name: `<strong>${e(data.clientName)}</strong>` })}
        </p>
        <p style="margin: 0 0 30px 0; color: #374151; font-size: 16px; line-height: 1.6;">
          ${parts.intro}
        </p>${
          parts.previous
            ? `
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #f3f4f6; border-radius: 8px; border: 1px solid #e5e7eb; margin-bottom: 20px;">
          <tr>
            <td style="padding: 20px;">
              <p style="margin: 0; color: #9ca3af; font-size: 14px; text-decoration: line-through;">
                <strong>${t("email.appointment.before")}</strong> ${e(parts.previous)}
              </p>
            </td>
          </tr>
        </table>`
            : ""
        }
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: ${parts.card.background}; border-radius: 8px; border: 1px solid ${parts.card.border};">
          <tr>
            <td style="padding: 25px;">
              <h2 style="margin: 0 0 20px 0; color: ${parts.card.titleColor}; font-size: 18px; border-bottom: 2px solid ${parts.card.accent}; padding-bottom: 10px;">
                ${parts.card.title}
              </h2>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows}
              </table>
            </td>
          </tr>
        </table>
        <p style="margin: 30px 0 0 0; color: ${parts.closingColor ?? "#374151"}; font-size: 14px; line-height: 1.6;">
          ${parts.closing}
        </p>
      </td>
    </tr>
    <tr>
      <td style="background-color: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px; border: 1px solid #e5e7eb; border-top: none;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td style="text-align: center;">
              <p style="margin: 0 0 10px 0; color: #111827; font-size: 16px; font-weight: 600;">${e(data.salonName)}</p>
              ${data.salonAddress ? `<p style="margin: 0 0 5px 0; color: #6b7280; font-size: 14px;">📍 ${e(data.salonAddress)}</p>` : ""}
              ${data.salonPhone ? `<p style="margin: 0; color: #6b7280; font-size: 14px;">📞 ${e(data.salonPhone)}</p>` : ""}
            </td>
          </tr>
        </table>
        <p style="margin: 20px 0 0 0; text-align: center; color: #9ca3af; font-size: 12px;">
          ${t("email.sentTo", { email: e(data.clientEmail) })}
        </p>
      </td>
    </tr>
  </table>
</body>
</html>
    `.trim();
  }

  private appointmentRows(data: AppointmentEmailData): Array<[string, string | undefined]> {
    return [
      [t("email.appointment.rows.service"), data.serviceName],
      [t("email.appointment.rows.professional"), data.professionalName],
      [t("email.appointment.rows.date"), displayDate(data.date)],
      [t("email.appointment.rows.time"), data.time],
      // Which of the salon's locations (multi-local); its address is
      // salonAddress, under the salon's name.
      [t("email.appointment.rows.location"), data.locationName || undefined],
    ];
  }

  private generateConfirmationHtml(data: AppointmentEmailData): string {
    const deadline = this.cancelDeadline(data);
    const link = data.cancelUrl ? this.linkTo(data.cancelUrl) : null;
    const cancel = link
      ? ` ${link.linkStart}${t("email.appointment.cancelLink")}${link.linkEnd}${deadline ? ` ${deadline}` : ""}`
      : "";
    if (data.pending) {
      return this.appointmentHtml(data, {
        title: t("email.appointment.pending.title"),
        intro: t("email.appointment.pending.intro", { salon: this.escapeHtml(data.salonName) }),
        card: cardDefault(),
        rows: this.appointmentRows(data),
        closing: `${t("email.appointment.pending.closing")}${cancel}`,
      });
    }
    return this.appointmentHtml(data, {
      title: t("email.appointment.confirmed.title"),
      intro: t("email.appointment.confirmed.intro"),
      card: cardDefault(),
      rows: this.appointmentRows(data),
      closing: `${t("email.appointment.confirmed.closing")}${cancel}`,
    });
  }

  private generateReminderHtml(data: AppointmentEmailData, hoursBefore: number): string {
    const soon = hoursBefore === 1;
    return this.appointmentHtml(data, {
      title: t("email.appointment.reminder.title"),
      banner: soon
        ? { color: "#ef4444", text: t("email.appointment.reminder.bannerSoon") }
        : { color: "#f59e0b", text: t("email.appointment.reminder.bannerTomorrow") },
      intro: soon ? t("email.appointment.reminder.introSoon") : t("email.appointment.reminder.introTomorrow"),
      card: cardDefault(),
      rows: this.appointmentRows(data),
      closing: soon ? t("email.appointment.reminder.closingSoon") : t("email.appointment.reminder.closingTomorrow"),
      closingColor: soon ? "#ef4444" : undefined,
    });
  }

  private generateCancellationHtml(data: AppointmentEmailData, reason?: string): string {
    return this.appointmentHtml(data, {
      title: t("email.appointment.cancelled.title"),
      intro: t("email.appointment.cancelled.intro"),
      card: { title: t("email.appointment.cancelled.cardTitle"), background: "#fef2f2", border: "#fecaca", titleColor: "#991b1b", accent: "#f87171" },
      rows: [...this.appointmentRows(data), [t("email.appointment.rows.reason"), reason || undefined]],
      closing: data.bookingUrl
        ? t("email.appointment.cancelled.closingWithLink", this.linkTo(data.bookingUrl))
        : t("email.appointment.cancelled.closing"),
    });
  }

  private generateRescheduledHtml(data: AppointmentEmailData, oldDate: string, oldTime: string): string {
    return this.appointmentHtml(data, {
      title: t("email.appointment.rescheduled.title"),
      intro: t("email.appointment.rescheduled.intro"),
      previous: t("email.appointment.previous", { date: displayDate(oldDate), time: oldTime }),
      card: { title: t("email.appointment.rescheduled.cardTitle"), background: "#f0fdf4", border: "#bbf7d0", titleColor: "#166534", accent: "#4ade80" },
      rows: this.appointmentRows(data),
      closing: t("email.appointment.rescheduled.closing"),
    });
  }

  // ==================== Appointment emails: plain text ====================

  /** The plain-text version: the same content, not HTML, so nothing is escaped. */
  private appointmentText(
    data: AppointmentEmailData,
    parts: { title: string; intro: string; previous?: string; cardTitle: string; extraRows?: string[]; closing: string },
  ): string {
    return [
      data.salonName,
      parts.title,
      "",
      t("email.greeting", { name: data.clientName }),
      "",
      parts.intro,
      "",
      ...(parts.previous ? [t("email.appointment.beforeText", { previous: parts.previous }), ""] : []),
      parts.cardTitle.toUpperCase(),
      "-".repeat(parts.cardTitle.length),
      `${t("email.appointment.rows.service")}: ${data.serviceName}`,
      `${t("email.appointment.rows.professional")}: ${data.professionalName}`,
      `${t("email.appointment.rows.date")}: ${displayDate(data.date)}`,
      `${t("email.appointment.rows.time")}: ${data.time}`,
      ...(data.locationName ? [`${t("email.appointment.rows.location")}: ${data.locationName}`] : []),
      ...(parts.extraRows ?? []),
      "",
      parts.closing,
      "",
      data.salonName,
      ...(data.salonAddress ? [t("email.appointment.address", { address: data.salonAddress })] : []),
      ...(data.salonPhone ? [t("email.appointment.phone", { phone: data.salonPhone })] : []),
      "",
      t("email.sentTo", { email: data.clientEmail }),
    ].join("\n");
  }

  private generateConfirmationText(data: AppointmentEmailData): string {
    const deadline = this.cancelDeadline(data);
    const cancel = data.cancelUrl
      ? `\n${t("email.appointment.cancelLinkText", { url: data.cancelUrl })}${deadline ? `\n${deadline}` : ""}`
      : "";
    if (data.pending) {
      return this.appointmentText(data, {
        title: t("email.appointment.pending.title"),
        intro: t("email.appointment.pending.intro", { salon: data.salonName }),
        cardTitle: t("email.appointment.pending.cardTitleText"),
        closing: `${t("email.appointment.pending.closing")}${cancel}`,
      });
    }
    return this.appointmentText(data, {
      title: t("email.appointment.confirmed.title"),
      intro: t("email.appointment.confirmed.intro"),
      cardTitle: t("email.appointment.confirmed.cardTitleText"),
      closing: `${t("email.appointment.confirmed.closing")}${cancel}`,
    });
  }

  private generateReminderText(data: AppointmentEmailData, hoursBefore: number): string {
    const soon = hoursBefore === 1;
    return this.appointmentText(data, {
      title: t("email.appointment.reminder.title"),
      intro: soon ? t("email.appointment.reminder.introSoon") : t("email.appointment.reminder.introTomorrow"),
      cardTitle: t("email.appointment.confirmed.cardTitleText"),
      closing: soon ? t("email.appointment.reminder.closingSoon") : t("email.appointment.reminder.closingTomorrow"),
    });
  }

  private generateCancellationText(data: AppointmentEmailData, reason?: string): string {
    return this.appointmentText(data, {
      title: t("email.appointment.cancelled.title"),
      intro: t("email.appointment.cancelled.intro"),
      cardTitle: t("email.appointment.cancelled.cardTitleText"),
      extraRows: reason ? [`${t("email.appointment.rows.reason")}: ${reason}`] : [],
      closing: data.bookingUrl
        ? t("email.appointment.cancelled.closingWithUrl", { url: data.bookingUrl })
        : t("email.appointment.cancelled.closing"),
    });
  }

  private generateRescheduledText(data: AppointmentEmailData, oldDate: string, oldTime: string): string {
    return this.appointmentText(data, {
      title: t("email.appointment.rescheduled.title"),
      intro: t("email.appointment.rescheduled.intro"),
      previous: t("email.appointment.previous", { date: displayDate(oldDate), time: oldTime }),
      cardTitle: t("email.appointment.rescheduled.cardTitleText"),
      closing: t("email.appointment.rescheduled.closing"),
    });
  }

  /**
   * The post-visit review request (google_reviews_auto add-on).
   *
   * This used to be in English with a "Leave a Review" button pointing at
   * "#": the client got an email with nowhere to go. It now links to the
   * salon's review page and carries a one-click way to stop these emails,
   * because a review request is not something the client asked for.
   */
  async sendReviewRequest(data: {
    to: string;
    clientName: string;
    serviceName: string;
    salonName: string;
    reviewUrl: string;
    optOutUrl: string;
    /**
     * The client's points ("Mostrar puntos en el email tras la visita"):
     * shown when given (reviewEmailPoints decides).
     */
    loyalty?: { balance: number; expiryRule: string | null } | null;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }
    const salon = this.escapeHtml(data.salonName);
    const greeting = data.clientName
      ? t("email.greeting", { name: this.escapeHtml(data.clientName) })
      : t("email.greetingNoName");
    const subject = t("email.review.subject", { salon: data.salonName });

    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:22px;font-weight:700;margin-bottom:16px;">${salon}</div>
          <p style="font-size:16px;line-height:1.6;margin:0 0 16px 0;">${greeting}</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 24px 0;">
            ${t("email.review.thanks", { service: this.escapeHtml(data.serviceName) })}
            ${t("email.review.minute")}
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
            <tr><td style="background:#7c3aed;border-radius:8px;">
              <a href="${this.escapeHtml(data.reviewUrl)}" style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">${t("email.review.button")}</a>
            </td></tr>
          </table>
          <p style="font-size:13px;color:#64748b;line-height:1.6;margin:0 0 8px 0;">${t("email.review.expires")}</p>
          ${data.loyalty ? this.pointsBlockHtml(t("email.points.have", { points: this.pointsText(data.loyalty.balance), salon }), data.loyalty.expiryRule) : ""}
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
          <p style="font-size:12px;color:#94a3b8;line-height:1.5;margin:0;">
            ${t("email.review.onBehalf", { salon })}
            <a href="${this.escapeHtml(data.optOutUrl)}" style="color:#94a3b8;">${t("email.review.optOut")}</a>.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();

    const text = [
      data.clientName ? t("email.greeting", { name: data.clientName }) : t("email.greetingNoName"),
      ``,
      t("email.review.thanksText", { salon: data.salonName, service: data.serviceName }),
      data.reviewUrl,
      ``,
      t("email.review.expires"),
      ...(data.loyalty
        ? [
            ``,
            t("email.points.have", { points: this.pointsText(data.loyalty.balance), salon: data.salonName }),
            ...(data.loyalty.expiryRule ? [`${data.loyalty.expiryRule}.`] : []),
          ]
        : []),
      ``,
      t("email.review.optOutText", { url: data.optOutUrl }),
    ].join("\n");

    // No List-Unsubscribe header: the generic one points at the staff
    // dashboard, which a client cannot use. The opt-out link in the body
    // is the client's way out.
    return this.sendEmail({ to: data.to, subject, html, text });
  }
  // ==================== Activation lifecycle (A3 / A4) ====================
  //
  // `AuthService.register` used to send nothing at all: the first email a new
  // salon ever received was the trial-expiry warning on day 11. A signup that
  // did not come back the next day got no nudge whatsoever.

  /**
   * Sent immediately after signup. Names the three things that have to happen
   * for the salon to get value, in the order the checklist now puts them,
   * because a welcome email that says only "welcome" is wasted.
   */
  async sendWelcome(data: {
    to: string;
    tenantName: string;
    ownerName?: string | null;
    dashboardUrl: string;
    verifyUrl?: string;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }

    const greeting = data.ownerName
      ? `Hola ${this.escapeHtml(data.ownerName)},`
      : "Hola,";
    // No user text in the subject: anyone can sign up with someone else's
    // address, and the salon name went straight into a subject sent from
    // KiraRoom's domain (S7). The name stays in the body, escaped.
    const subject = "Te damos la bienvenida a KiraRoom";
    const steps = [
      "Configura tus datos, tus servicios y el horario del equipo.",
      "Comparte tu enlace de reservas o imprime tu QR.",
      "Importa tus clientas desde un CSV si ya las tienes en otro sistema.",
    ];
    const verifyBlock = data.verifyUrl
      ? `<p style="font-size:13px;color:#64748b;line-height:1.6;margin:0 0 24px 0;">Confirma tu correo para que no perdamos el contacto contigo: <a href="${data.verifyUrl}" style="color:#4f46e5;">verificar mi email</a>.</p>`
      : "";

    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;margin-bottom:8px;">KiraRoom</div>
          <p style="font-size:14px;color:#64748b;margin:0 0 24px 0;">Tu prueba de 14 días ya está activa</p>
          <p style="font-size:16px;line-height:1.6;margin:0 0 16px 0;">${greeting}</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 16px 0;">
            <strong>${this.escapeHtml(data.tenantName)}</strong> ya está creado. Tienes 14 días
            con todo el plan Pro incluido, sin tarjeta.
          </p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 8px 0;">Tres pasos y empiezas a recibir reservas:</p>
          <ol style="font-size:15px;line-height:1.7;margin:0 0 24px 0;padding-left:20px;">
            ${steps.map((s) => `<li>${s}</li>`).join("")}
          </ol>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
            <tr><td style="background:#4f46e5;border-radius:8px;">
              <a href="${data.dashboardUrl}" style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">Entrar en mi salón</a>
            </td></tr>
          </table>
          ${verifyBlock}
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
          <p style="font-size:12px;color:#94a3b8;line-height:1.5;margin:0;">
            Responde a este correo si te atascas en algo. Contesta una persona.
          </p>
        </td></tr>
      </table>
      <p style="font-size:11px;color:#94a3b8;margin:16px 0 0 0;">(c) ${new Date().getFullYear()} KiraRoom SaaS - España</p>
    </td></tr>
  </table>
</body>
</html>`.trim();

    const text = [
      data.ownerName ? `Hola ${data.ownerName},` : "Hola,",
      ``,
      `${data.tenantName} ya está creado en KiraRoom. Tienes 14 días con todo el plan Pro incluido, sin tarjeta.`,
      ``,
      `Tres pasos y empiezas a recibir reservas:`,
      ...steps.map((s, i) => `${i + 1}. ${s}`),
      ``,
      `Entra en tu salón: ${data.dashboardUrl}`,
      ...(data.verifyUrl ? [``, `Confirma tu correo: ${data.verifyUrl}`] : []),
      ``,
      `Responde a este correo si te atascas. Contesta una persona.`,
    ].join("\n");

    // "Responde a este correo": the answer goes to a mailbox someone reads
    // (SUPPORT_EMAIL), not to the sender, which may be a noreply@. Unset:
    // no Reply-To, as before.
    const replyTo = (process.env.SUPPORT_EMAIL ?? "").trim() || undefined;
    return this.sendEmail({ to: data.to, subject, html, text, replyTo });
  }

  /**
   * Standalone email-verification request, for a resend. The signup path
   * folds the link into the welcome email instead, so a new salon does not
   * get two emails at once.
   */
  async sendEmailVerification(data: {
    to: string;
    tenantName: string;
    ownerName?: string | null;
    verifyUrl: string;
    expiresAt: Date;
  }): Promise<{ success: boolean; id?: string; error?: string; skipped?: boolean }> {
    if (await this.shouldSkipBouncedUser(data.to)) {
      return { success: false, skipped: true, error: "email_bounced" };
    }

    const greeting = data.ownerName
      ? `Hola ${this.escapeHtml(data.ownerName)},`
      : "Hola,";
    const hours = Math.max(
      1,
      Math.round((data.expiresAt.getTime() - Date.now()) / 3600000),
    );
    const subject = "Confirma tu correo en KiraRoom";

    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;margin-bottom:24px;">KiraRoom</div>
          <p style="font-size:16px;line-height:1.6;margin:0 0 16px 0;">${greeting}</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 24px 0;">
            Confirma que este correo es tuyo para que los avisos de
            <strong>${this.escapeHtml(data.tenantName)}</strong> te lleguen de verdad.
            El enlace caduca en ${hours} hora(s).
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
            <tr><td style="background:#4f46e5;border-radius:8px;">
              <a href="${data.verifyUrl}" style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">Confirmar mi correo</a>
            </td></tr>
          </table>
          <p style="font-size:12px;color:#94a3b8;word-break:break-all;background:#f1f5f9;padding:12px;border-radius:6px;margin:0;">
            ${data.verifyUrl}
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();

    const text = [
      greeting,
      ``,
      `Confirma que este correo es tuyo para que los avisos de ${data.tenantName} te lleguen:`,
      data.verifyUrl,
      ``,
      `El enlace caduca en ${hours} hora(s).`,
    ].join("\n");

    return this.sendEmail({ to: data.to, subject, html, text });
  }

  /**
   * The password-reset link. Transactional: no unsubscribe header, and sent
   * even to an address that bounced before (the person is asking for it).
   */
  async sendPasswordReset(data: {
    to: string;
    name?: string | null;
    salon?: string | null;
    resetUrl: string;
  }): Promise<{ success: boolean; id?: string; error?: string }> {
    const greeting = data.name ? `Hola ${this.escapeHtml(data.name)},` : "Hola,";
    const where = data.salon
      ? `tu cuenta de cliente en <strong>${this.escapeHtml(data.salon)}</strong>`
      : "tu cuenta de KiraRoom";
    const subject = "Restablece tu contraseña de KiraRoom";
    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:24px;font-weight:700;margin-bottom:24px;">KiraRoom</div>
          <p style="font-size:16px;line-height:1.6;margin:0 0 16px 0;">${greeting}</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 24px 0;">
            Alguien ha pedido restablecer la contraseña de ${where}.
            Si has sido tú, elige una nueva con este enlace. Caduca en una hora y solo sirve una vez.
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
            <tr><td style="background:#4f46e5;border-radius:8px;">
              <a href="${data.resetUrl}" style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">Elegir una contraseña nueva</a>
            </td></tr>
          </table>
          <p style="font-size:14px;line-height:1.6;margin:0 0 16px 0;color:#475569;">
            Si no lo has pedido tú, ignora este correo: tu contraseña no cambia.
          </p>
          <p style="font-size:12px;color:#64748b;word-break:break-all;background:#f1f5f9;padding:12px;border-radius:6px;margin:0;">
            ${data.resetUrl}
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();
    const text = [
      data.name ? `Hola ${data.name},` : "Hola,",
      "",
      `Alguien ha pedido restablecer la contraseña de ${data.salon ? `tu cuenta de cliente en ${data.salon}` : "tu cuenta de KiraRoom"}.`,
      "Si has sido tú, elige una nueva aquí (caduca en una hora y solo sirve una vez):",
      data.resetUrl,
      "",
      "Si no lo has pedido tú, ignora este correo: tu contraseña no cambia.",
    ].join("\n");
    return this.sendEmail({ to: data.to, subject, html, text });
  }

  /**
   * An invoice, with its PDF attached, sent by the salon to its client
   * (POST /invoices/:id/email). Signed with the salon's name; replies go to
   * the salon's own address when it has one. Transactional: no unsubscribe.
   */
  /** "1 punto", "120 puntos", "-30 puntos". */
  private pointsText(n: number): string {
    const shown = { n: n.toLocaleString("es-ES") };
    return Math.abs(n) === 1 ? t("email.points.one", shown) : t("email.points.other", shown);
  }

  /** The receipt's points lines: what the sale earned, the balance. */
  private salePointsLines(l: { pointsEarned: number; balance: number }): string[] {
    return [
      ...(l.pointsEarned > 0 ? [t("email.points.earned", { points: this.pointsText(l.pointsEarned) })] : []),
      t("email.points.balance", { points: this.pointsText(l.balance) }),
    ];
  }

  /** A small boxed block with the points (`htmlBody` already escaped) and the expiry rule. */
  private pointsBlockHtml(htmlBody: string, expiryRule: string | null): string {
    const rule = expiryRule
      ? `<div style="font-size:12px;color:#64748b;margin-top:4px;">${this.escapeHtml(expiryRule)}.</div>`
      : "";
    return `<div style="background:#faf5ff;border:1px solid #e9d5ff;border-radius:8px;padding:12px 16px;margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#3b0764;">${htmlBody}${rule}</div>`;
  }

  async sendInvoice(data: {
    to: string;
    recipientName: string;
    salonName: string;
    salonEmail?: string | null;
    /** "Factura", "Factura simplificada" or "Factura rectificativa". */
    title: string;
    number: string;
    /** dd/mm/yyyy. */
    issueDate: string;
    /** "30,00 €". */
    total: string;
    pdf: Buffer;
    filename: string;
    /** A till sale's points (saleLoyaltyBlock): earned, balance, expiry rule. */
    loyalty?: { pointsEarned: number; balance: number; expiryRule: string | null } | null;
  }): Promise<{ success: boolean; id?: string; error?: string }> {
    const points = data.loyalty ? this.salePointsLines(data.loyalty) : [];
    const e = (v: unknown) => this.escapeHtml(v);
    const subject = t("email.invoice.subject", { title: data.title, number: data.number, salon: data.salonName });
    const greeting = data.recipientName ? t("email.greeting", { name: e(data.recipientName) }) : t("email.greetingNoName");
    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;padding:32px;">
        <tr><td>
          <div style="font-size:22px;font-weight:700;margin-bottom:16px;">${e(data.salonName)}</div>
          <p style="font-size:16px;line-height:1.6;margin:0 0 16px 0;">${greeting}</p>
          <p style="font-size:15px;line-height:1.6;margin:0 0 20px 0;">
            ${t("email.invoice.attached", { title: e(data.title.toLowerCase()), number: `<strong>${e(data.number)}</strong>` })}
          </p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;margin:0 0 24px 0;">
            <tr><td style="padding:16px 20px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="padding:4px 0;color:#6b7280;font-size:14px;width:120px;">${t("email.invoice.number")}:</td>
                  <td style="padding:4px 0;color:#111827;font-size:14px;font-weight:500;">${e(data.number)}</td>
                </tr>
                <tr>
                  <td style="padding:4px 0;color:#6b7280;font-size:14px;">${t("email.invoice.date")}:</td>
                  <td style="padding:4px 0;color:#111827;font-size:14px;font-weight:500;">${e(data.issueDate)}</td>
                </tr>
                <tr>
                  <td style="padding:4px 0;color:#6b7280;font-size:14px;">${t("email.invoice.total")}:</td>
                  <td style="padding:4px 0;color:#111827;font-size:14px;font-weight:500;">${e(data.total)}</td>
                </tr>
              </table>
            </td></tr>
          </table>
          ${points.length ? this.pointsBlockHtml(points.map((l) => e(l)).join("<br>"), data.loyalty?.expiryRule ?? null) : ""}
          <p style="font-size:14px;line-height:1.6;margin:0;color:#475569;">
            ${t("email.invoice.questions", { salon: e(data.salonName) })}
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();
    const text = [
      data.recipientName ? t("email.greeting", { name: data.recipientName }) : t("email.greetingNoName"),
      "",
      t("email.invoice.attachedText", { title: data.title.toLowerCase(), number: data.number, salon: data.salonName }),
      "",
      `${t("email.invoice.number")}: ${data.number}`,
      `${t("email.invoice.date")}: ${data.issueDate}`,
      `${t("email.invoice.total")}: ${data.total}`,
      ...(points.length ? ["", ...points, ...(data.loyalty?.expiryRule ? [`${data.loyalty.expiryRule}.`] : [])] : []),
      "",
      t("email.invoice.questions", { salon: data.salonName }),
    ].join("\n");
    return this.sendEmail({
      to: data.to,
      subject,
      html,
      text,
      replyTo: data.salonEmail || undefined,
      attachments: [{ filename: data.filename, content: data.pdf, contentType: "application/pdf" }],
    });
  }
}

/** Longest piece of the reporter's subject the acknowledgement repeats. */
export const BUG_REPORT_ACK_EXCERPT_CHARS = 60;

/** The subject on one line, control characters removed, cut to the excerpt length. */
export function bugReportExcerpt(subject: string): string {
  // eslint-disable-next-line no-control-regex
  const flat = subject.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return flat.length > BUG_REPORT_ACK_EXCERPT_CHARS ? `${flat.slice(0, BUG_REPORT_ACK_EXCERPT_CHARS - 1)}…` : flat;
}
