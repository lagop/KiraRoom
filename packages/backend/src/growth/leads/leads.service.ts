import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Cron } from "@nestjs/schedule";
import { formatMoneyCents, PLAN_PRICES } from "@kira/shared";
import { PrismaService } from "../../common/prisma/prisma.service";
import { runUnscoped } from "../../common/tenancy/tenant.context";
import { MonitoredJob } from "../../common/ops-alerts/ops-alert-sink";
import { salonLocalHour } from "../../common/salon-clock";
import { normalizeEmail } from "../../auth/email-normalize";
import { isDisposableEmail } from "../../auth/abuse/disposable-email-domains";
import { EmailService } from "../../notifications/services/email.service";
import { letterEmail } from "../../notifications/services/letter-email";
import { FOUNDER_PRO_PRICE_CENTS, FOUNDER_SEAT_WHERE, FOUNDER_SEATS } from "../../payments/founder-price";
import { clientText as t } from "../../translations/client-texts";
import { marketingSiteUrl } from "../marketing-site";
import { cleanTag } from "../signup-origin";
import { LEAD_SERIES, LeadEmail, nextLeadEmail } from "./lead-series";
import { leadToken, LeadTokenUse, parseLeadToken } from "./lead-tokens";

/** The sentence next to the form (kiraroom.com). Change it when the sentence changes. */
export const LEAD_CONSENT_VERSION = "2026-12-19";
/** Where replies go: a mailbox somebody reads. */
export const LEAD_REPLY_TO = "info@kiraroom.com";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** The same address gets one confirmation (or the kit again) an hour at most. */
const RESEND_AFTER_MS = HOUR_MS;
/**
 * Confirmations a day to addresses nobody has confirmed. The form is open
 * to anyone, and a script typing other people's addresses must not spend the
 * reputation of the domain the salons' own emails go out from.
 */
export const MAX_CONFIRMATIONS_A_DAY = 200;
/** An address never confirmed is forgotten; one that unsubscribed, a year later. */
export const UNCONFIRMED_DAYS = 30;
export const UNSUBSCRIBED_DAYS = 365;
/** On the same clock as KiraRoom's other tips. */
const SEND_FROM_HOUR = 9;
const SEND_UNTIL_HOUR = 20;

interface LeadRow {
  id: string;
  email: string;
  source: string | null;
}

/**
 * The people who left their email on kiraroom.com for the "Kit del salón en
 * orden": the form, the confirmation (double opt-in), the series of emails
 * and the way out.
 */
@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  // ---------------------------------------------------------------- the form

  /**
   * Says the same whatever the address is: whether it was already there is
   * nobody else's business.
   */
  async request(
    input: { email: string; page?: string; source?: string; consent: boolean },
    ip: string,
    now: Date = new Date(),
  ): Promise<{ ok: true }> {
    if (input.consent !== true) throw new BadRequestException(t("growth.lead.consentMissing"));
    const email = normalizeEmail(input.email);
    if (isDisposableEmail(email)) throw new BadRequestException(t("growth.lead.emailDisposable"));

    const origin = { page: pagePath(input.page), source: cleanTag(input.source, 40) };
    const consent = { consentVersion: LEAD_CONSENT_VERSION, consentAt: now, consentIp: ip ? ip.slice(0, 64) : null };
    const existing = await this.prisma.marketingLead.findUnique({ where: { email } });
    if (existing?.unsubscribeReason === "complaint" || existing?.unsubscribeReason === "bounce") return { ok: true };

    const subscribed = !!existing?.confirmedAt && !existing.unsubscribedAt;
    const lead = existing
      ? await this.prisma.marketingLead.update({
          where: { email },
          // Already subscribed: her first consent stands.
          data: subscribed ? {} : { ...consent, ...origin },
        })
      : await this.prisma.marketingLead.upsert({ where: { email }, create: { email, ...origin, ...consent }, update: {} });

    // The claim: two clicks on the button send one email.
    const { count } = await this.prisma.marketingLead.updateMany({
      where: {
        id: lead.id,
        OR: [{ confirmationSentAt: null }, { confirmationSentAt: { lt: new Date(now.getTime() - RESEND_AFTER_MS) } }],
      },
      data: { confirmationSentAt: now },
    });
    if (count !== 1) return { ok: true };

    if (subscribed) {
      await this.send(lead, LEAD_SERIES[0]);
      return { ok: true };
    }
    const today = await this.prisma.marketingLead.count({
      where: { confirmationSentAt: { gte: new Date(now.getTime() - DAY_MS) }, confirmedAt: null },
    });
    if (today > MAX_CONFIRMATIONS_A_DAY) {
      this.logger.error(`Over ${MAX_CONFIRMATIONS_A_DAY} unconfirmed kit requests in a day: confirmation not sent`);
      return { ok: true };
    }
    const result = await this.sendConfirmation(lead);
    if (!result.success) {
      // She can press the button again at once.
      await this.prisma.marketingLead.update({ where: { id: lead.id }, data: { confirmationSentAt: null } });
    }
    return { ok: true };
  }

  /** The button of the first email. Sends the kit. */
  async confirm(token: string, now: Date = new Date()): Promise<{ confirmed: true }> {
    const id = this.parse("confirm", token);
    const lead = id ? await this.prisma.marketingLead.findUnique({ where: { id } }) : null;
    if (!lead) throw new NotFoundException(t("growth.lead.linkInvalid"));
    // She left after asking for this link: the old link does not bring her back.
    if (lead.unsubscribedAt && lead.unsubscribedAt >= lead.consentAt) {
      throw new NotFoundException(t("growth.lead.linkInvalid"));
    }
    const { count } = await this.prisma.marketingLead.updateMany({
      where: { id: lead.id, OR: [{ confirmedAt: null }, { unsubscribedAt: { not: null } }] },
      data: { confirmedAt: now, unsubscribedAt: null, unsubscribeReason: null },
    });
    // Opened twice: the kit has already gone.
    if (count === 1) {
      await this.prisma.marketingLeadEmail.deleteMany({ where: { leadId: lead.id, kind: "kit" } });
      await this.deliver(lead, LEAD_SERIES[0], now);
    }
    return { confirmed: true };
  }

  // ------------------------------------------------------------- the way out

  async unsubscribe(token: string, now: Date = new Date()): Promise<{ unsubscribed: true }> {
    const id = this.parse("unsubscribe", token);
    const lead = id ? await this.prisma.marketingLead.findUnique({ where: { id }, select: { id: true } }) : null;
    // A row already deleted has nothing left to unsubscribe from.
    if (!id) throw new NotFoundException(t("growth.lead.linkInvalid"));
    if (lead) {
      await this.prisma.marketingLead.updateMany({
        where: { id: lead.id, unsubscribedAt: null },
        data: { unsubscribedAt: now, unsubscribeReason: "link" },
      });
    }
    return { unsubscribed: true };
  }

  // -------------------------------------------------------------- the series

  @Cron("20 * * * *")
  @MonitoredJob("LeadsService.hourly")
  async hourly(): Promise<number> {
    return this.run(new Date());
  }

  /** Sends each lead the email that is due, one at most. Returns how many went. */
  async run(now: Date): Promise<number> {
    const hour = salonLocalHour(now, null);
    if (hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR) return 0;
    const lastDay = LEAD_SERIES[LEAD_SERIES.length - 1].days;
    const leads = await this.prisma.marketingLead.findMany({
      where: {
        // Past the last email there is nothing left to send; the margin is for a job that was down.
        confirmedAt: { not: null, gte: new Date(now.getTime() - (lastDay + 60) * DAY_MS) },
        unsubscribedAt: null,
        signedUpAt: null,
      },
      select: { id: true, email: true, source: true, confirmedAt: true, emails: { select: { kind: true, sentAt: true } } },
      orderBy: { confirmedAt: "asc" },
    });

    let sent = 0;
    for (const lead of leads) {
      const next = nextLeadEmail(lead.confirmedAt!, lead.emails, now);
      if (!next) continue;
      try {
        if (await this.hasAccount(lead)) continue;
        if (next.kind === "offer" && !(await this.seatsLeft())) {
          // No founder seats: the offer is marked as done and the tips go on.
          await this.claim(lead.id, next.kind, new Date(lead.confirmedAt!.getTime()));
          continue;
        }
        if (await this.deliver(lead, next, now)) sent += 1;
      } catch (err) {
        this.logger.warn(`Kit email ${next.kind} for lead ${lead.id} failed: ${(err as Error).message}`);
      }
    }
    if (sent) this.logger.log(`Kit emails: ${sent} sent`);
    return sent;
  }

  /** She already has a KiraRoom account: from then on it is the trial that writes to her. */
  private async hasAccount(lead: LeadRow): Promise<boolean> {
    const user = await runUnscoped(() =>
      this.prisma.user.findFirst({
        where: { email: { equals: lead.email, mode: "insensitive" }, role: { in: ["owner", "admin"] } },
        select: { createdAt: true },
      }),
    );
    if (!user) return false;
    await this.prisma.marketingLead.update({ where: { id: lead.id }, data: { signedUpAt: user.createdAt } });
    return true;
  }

  private async seatsLeft(): Promise<boolean> {
    const taken = await runUnscoped(() => this.prisma.tenant.count({ where: FOUNDER_SEAT_WHERE }));
    return taken < FOUNDER_SEATS;
  }

  /** Claims the email, sends it, and gives the claim back if it did not go. */
  private async deliver(lead: LeadRow, email: LeadEmail, now: Date): Promise<boolean> {
    const claimed = await this.claim(lead.id, email.kind, now);
    if (!claimed) return false;
    const result = await this.send(lead, email);
    if (!result.success) {
      await this.prisma.marketingLeadEmail.deleteMany({ where: { leadId: lead.id, kind: email.kind } });
      throw new Error(result.error ?? "email not sent");
    }
    return true;
  }

  private async claim(leadId: string, kind: string, sentAt: Date): Promise<boolean> {
    try {
      await this.prisma.marketingLeadEmail.create({ data: { leadId, kind, sentAt } });
      return true;
    } catch (err) {
      if ((err as { code?: string })?.code === "P2002") return false;
      throw err;
    }
  }

  // ------------------------------------------------------------- the emails

  private async sendConfirmation(lead: LeadRow) {
    const letter = letterEmail({
      hello: t("growth.helloNoName"),
      paragraphs: [t("growth.lead.confirm.body")],
      button: {
        label: t("growth.lead.confirm.button"),
        url: `${this.site()}/kit-salon/confirmar/?t=${this.token("confirm", lead.id)}`,
      },
      closing: [t("growth.lead.confirm.note")],
      signature: t("growth.signature"),
      footer: t("growth.lead.footer"),
    });
    return this.email.sendEmail({
      to: lead.email,
      subject: t("growth.lead.confirm.subject"),
      ...letter,
      fromName: t("growth.senderName"),
      replyTo: LEAD_REPLY_TO,
    });
  }

  private async send(lead: LeadRow, email: LeadEmail) {
    const token = this.token("unsubscribe", lead.id);
    const url = new URL(email.path, `${this.site()}/`);
    // The channel of the visit is the email; where she first came from is on her row.
    url.searchParams.set("utm_source", "email");
    url.searchParams.set("utm_medium", "kit");
    url.searchParams.set("utm_campaign", email.kind);
    const leave = `${this.site()}/kit-salon/baja/?t=${token}`;
    const letter = letterEmail({
      hello: t("growth.helloNoName"),
      paragraphs: email.paragraphs({
        price: wholeMoney(FOUNDER_PRO_PRICE_CENTS),
        list: wholeMoney(PLAN_PRICES.pro * 100),
      }),
      button: { label: email.button(), url: url.toString() },
      closing: email.closing?.(),
      signature: t("growth.signature"),
      footer: t("growth.lead.footer"),
      unsubscribe: { label: t("growth.lead.unsubscribe"), url: leave },
    });
    const api = this.config.get<string>("API_BASE_URL")?.trim().replace(/\/+$/, "");
    return this.email.sendEmail({
      to: lead.email,
      subject: email.subject(),
      ...letter,
      fromName: t("growth.senderName"),
      replyTo: LEAD_REPLY_TO,
      headers: api
        ? {
            // RFC 8058: the mail client's own unsubscribe button.
            "List-Unsubscribe": `<${api}/api/v1/public/leads/unsubscribe/${token}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          }
        : { "List-Unsubscribe": `<${leave}>` },
    });
  }

  private site(): string {
    return marketingSiteUrl((k) => this.config.get<string>(k));
  }

  private secret(): string {
    const secret = this.config.get<string>("JWT_SECRET");
    if (!secret) throw new Error("JWT_SECRET is required to sign the kit's links");
    return secret;
  }

  token(use: LeadTokenUse, leadId: string): string {
    return leadToken(this.secret(), use, leadId);
  }

  private parse(use: LeadTokenUse, token: unknown): string | null {
    return parseLeadToken(this.secret(), use, token);
  }

  // ------------------------------------------------------------ forgetting

  /** Addresses never confirmed, and the ones that left long ago. */
  @Cron("50 4 * * *")
  @MonitoredJob("LeadsService.forget")
  async forget(): Promise<number> {
    const before = (days: number) => new Date(Date.now() - days * DAY_MS);
    const { count } = await this.prisma.marketingLead.deleteMany({
      where: {
        OR: [
          { confirmedAt: null, consentAt: { lt: before(UNCONFIRMED_DAYS) } },
          { unsubscribedAt: { lt: before(UNSUBSCRIBED_DAYS) } },
        ],
      },
    });
    if (count) this.logger.log(`Kit: ${count} old addresses deleted`);
    return count;
  }

  // ------------------------------------------------------------ the console

  /** How many left their email, by channel, for «Activación». */
  async summary(): Promise<LeadSummary> {
    const rows = await this.prisma.marketingLead.findMany({
      select: { source: true, page: true, confirmedAt: true, unsubscribedAt: true, signedUpAt: true },
    });
    return summarizeLeads(rows);
  }
}

export interface LeadSummary {
  total: number;
  confirmed: number;
  unsubscribed: number;
  signedUp: number;
  bySource: Array<{ source: string; total: number; confirmed: number; signedUp: number }>;
  byPage: Array<{ page: string; total: number; confirmed: number }>;
}

export function summarizeLeads(
  rows: ReadonlyArray<{ source: string | null; page: string | null; confirmedAt: Date | null; unsubscribedAt: Date | null; signedUpAt: Date | null }>,
): LeadSummary {
  const by = <K extends string>(key: K, of: (r: (typeof rows)[number]) => string) => {
    const out = new Map<string, { total: number; confirmed: number; signedUp: number }>();
    for (const r of rows) {
      const k = of(r);
      const cur = out.get(k) ?? { total: 0, confirmed: 0, signedUp: 0 };
      cur.total += 1;
      if (r.confirmedAt) cur.confirmed += 1;
      if (r.signedUpAt) cur.signedUp += 1;
      out.set(k, cur);
    }
    return [...out.entries()]
      .map(([k, v]) => ({ [key]: k, ...v }) as Record<K, string> & typeof v)
      .sort((a, b) => b.total - a.total);
  };
  return {
    total: rows.length,
    confirmed: rows.filter((r) => r.confirmedAt).length,
    unsubscribed: rows.filter((r) => r.unsubscribedAt).length,
    signedUp: rows.filter((r) => r.signedUpAt).length,
    bySource: by("source", (r) => r.source ?? "directo"),
    byPage: by("page", (r) => r.page ?? "/").map(({ page, total, confirmed }) => ({ page, total, confirmed })),
  };
}

/** The path of the page the form was on ("/guias/cierre-de-caja-salon/"), without its query. */
export function pagePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.split(/[?#]/)[0];
  return /^\/[a-z0-9/_-]{0,119}$/i.test(path) ? path : null;
}

/** A price with no cents to show. */
function wholeMoney(cents: number): string {
  return formatMoneyCents(cents).replace(/,00(?=\D|$)/, "");
}
