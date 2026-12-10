import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Cron } from "@nestjs/schedule";
import { AppointmentSource } from "@prisma/client";
import { PrismaService } from "../common/prisma/prisma.service";
import { runUnscoped } from "../common/tenancy/tenant.context";
import { EmailService } from "../notifications/services/email.service";
import { appBaseUrl } from "../common/app-base-url";
import { MonitoredJob } from "../common/ops-alerts/ops-alert-sink";
import { mintEmailVerificationToken, verifyEmailUrl } from "../auth/email-verification-token";
import { salonPublicUrlFromEnv } from "../web-domain/public-url";
import { OnboardingDetectorService } from "./onboarding-detector.service";
import { OnboardingNudgeService } from "./onboarding-nudge.service";

const HOUR_MS = 3_600_000;
const BATCH = 200;

export type LifecycleEmailKind = "verify_email" | "share_link" | "first_booking";

/**
 * The trial's emails, by hours after signup. Each is looked at for 24 hours
 * (the job runs hourly), so the 09:00-20:00 rule always leaves a slot.
 * Day 2 is OnboardingNudgeService's reminder.
 */
export const LIFECYCLE_EMAILS: ReadonlyArray<{ kind: LifecycleEmailKind; afterHours: number }> = [
  { kind: "verify_email", afterHours: 24 }, // day 1
  { kind: "share_link", afterHours: 96 }, // day 4
  { kind: "first_booking", afterHours: 168 }, // day 7
];
export const LIFECYCLE_WINDOW_HOURS = 24;

/** Sent only from 09:00 to 19:59 on the salon's clock. */
export const SEND_FROM_HOUR = 9;
export const SEND_UNTIL_HOUR = 20;

/**
 * Appointments a client made herself: the booking page (online, also the
 * virtual receptionist's bookings), the widget and Instagram. Staff, phone
 * and walk-in ones (and imported ones, which are staff) are the salon's.
 */
export const CLIENT_BOOKING_SOURCES: readonly AppointmentSource[] = [
  AppointmentSource.online,
  AppointmentSource.widget,
  AppointmentSource.instagram,
];

/** The hour (0-23) on the salon's clock; Madrid when its zone is unknown. */
export function salonLocalHour(now: Date, timeZone: string | null | undefined): number {
  const hourIn = (tz: string) =>
    Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hourCycle: "h23" })
        .formatToParts(now)
        .find((p) => p.type === "hour")?.value,
    );
  try {
    return hourIn(timeZone || "Europe/Madrid");
  } catch {
    return hourIn("Europe/Madrid");
  }
}

export function withinSendingHours(now: Date, timeZone: string | null | undefined): boolean {
  const hour = salonLocalHour(now, timeZone);
  return hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
}

interface LifecycleTenant {
  id: string;
  name: string;
  slug: string;
  timezone: string | null;
  customDomain: { domain: string; verifiedAt: Date | null } | null;
  onboardingState: { finishedAt: Date | null } | null;
}

/**
 * The trial's lifecycle emails to the salon's owner, besides the day-2
 * reminder (OnboardingNudgeService):
 *
 * - day 1 (24-48 h): her email is not confirmed yet. A fresh verification
 *   link (the welcome one lasts 48 hours) and what confirming turns on.
 *   About the account, so it goes even to an owner who opted out of tips.
 * - day 4 (96-120 h): the setup is finished but the booking link has not
 *   been shared (the widget_qr_setup detector: no share recorded, no widget,
 *   no online booking). The link and three places to put it.
 * - day 7 (168-192 h): the setup is finished and no client has booked
 *   (CLIENT_BOOKING_SOURCES, test bookings left out). Three tips and the
 *   test booking.
 *
 * All three: salons in their trial only (not blocked, deleted, internal or
 * past the trial's end), from 09:00 to 20:00 on the salon's clock. Day 4 and
 * 7 are tips: they respect User.productTipsOptOutAt and carry the same
 * one-click unsubscribe as the day-2 reminder.
 *
 * Once per salon and kind: a TenantLifecycleEmail row is created before the
 * send (unique tenantId + kind, so a second run or instance cannot claim it
 * too) and deleted when the email fails, so the next hour retries. An
 * address that bounced keeps the claim, like the day-2 reminder.
 */
@Injectable()
export class TrialLifecycleEmailsService {
  private readonly logger = new Logger(TrialLifecycleEmailsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly detector: OnboardingDetectorService,
    private readonly nudges: OnboardingNudgeService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  @Cron("40 * * * *")
  @MonitoredJob("TrialLifecycleEmailsService.hourly")
  async hourly(): Promise<number> {
    try {
      return await this.run(new Date());
    } catch (err) {
      this.logger.error(`Trial lifecycle emails failed: ${(err as Error).message}`);
      return 0;
    }
  }

  /** Returns how many were sent. */
  async run(now: Date = new Date()): Promise<number> {
    let sent = 0;
    for (const { kind, afterHours } of LIFECYCLE_EMAILS) {
      const tenants = await this.candidates(kind, afterHours, now);
      for (const t of tenants) {
        if (!withinSendingHours(now, t.timezone)) continue;
        try {
          if (await this.sendOne(kind, t, now)) sent += 1;
        } catch (err) {
          this.logger.warn(`Trial email ${kind} for ${t.id} failed: ${(err as Error).message}`);
        }
      }
    }
    if (sent) this.logger.log(`Trial lifecycle emails: ${sent} sent`);
    return sent;
  }

  /** Salons in this email's 24 hours, in their trial, that have not had it. */
  private candidates(kind: LifecycleEmailKind, afterHours: number, now: Date): Promise<LifecycleTenant[]> {
    const from = new Date(now.getTime() - (afterHours + LIFECYCLE_WINDOW_HOURS) * HOUR_MS);
    const to = new Date(now.getTime() - afterHours * HOUR_MS);
    return runUnscoped(() =>
      this.prisma.tenant.findMany({
        where: {
          createdAt: { gt: from, lte: to },
          subscriptionStatus: "trialing",
          // Tips are for the trial itself: none once it has ended (also not in its margin).
          OR: [{ trialEnd: null }, { trialEnd: { gt: now } }],
          deletedAt: null,
          blockedAt: null,
          isInternal: false,
          lifecycleEmails: { none: { kind } },
        },
        select: {
          id: true,
          name: true,
          slug: true,
          timezone: true,
          customDomain: { select: { domain: true, verifiedAt: true } },
          onboardingState: { select: { finishedAt: true } },
        },
        orderBy: { createdAt: "asc" },
        take: BATCH,
      }),
    ) as Promise<LifecycleTenant[]>;
  }

  private async sendOne(kind: LifecycleEmailKind, t: LifecycleTenant, now: Date): Promise<boolean> {
    const owner = await runUnscoped(() =>
      this.prisma.user.findFirst({
        where: { tenantId: t.id, role: "owner", isActive: true },
        orderBy: { createdAt: "asc" },
        select: { id: true, email: true, firstName: true, isEmailVerified: true, productTipsOptOutAt: true },
      }),
    );
    if (!owner?.email) return false;
    if (!(await this.applies(kind, t, owner))) return false;

    const claim = await this.claim(t.id, kind, now);
    if (!claim) return false;

    const result = await this.deliver(kind, t, owner, now);
    if (!result.success) {
      if (!result.skipped) {
        await runUnscoped(() => this.prisma.tenantLifecycleEmail.deleteMany({ where: { id: claim.id } }));
        throw new Error(`email not sent: ${result.error}`);
      }
      return false;
    }
    return true;
  }

  /** Whether this email is still worth sending to this salon. */
  private async applies(
    kind: LifecycleEmailKind,
    t: LifecycleTenant,
    owner: { isEmailVerified: boolean; productTipsOptOutAt: Date | null },
  ): Promise<boolean> {
    if (kind === "verify_email") return !owner.isEmailVerified;
    // Tips: not to an owner who unsubscribed, and only once the setup is done
    // (before that, the public page cannot take a booking).
    if (owner.productTipsOptOutAt || !t.onboardingState?.finishedAt) return false;
    if (kind === "share_link") {
      return !(await runUnscoped(() => this.detector.hasSharedBookingLink(t.id)));
    }
    const booked = await runUnscoped(() =>
      this.prisma.appointment.findFirst({
        where: { tenantId: t.id, isTest: false, source: { in: [...CLIENT_BOOKING_SOURCES] } },
        select: { id: true },
      }),
    );
    return !booked;
  }

  /** The row that says it went; null when another run already has it. */
  private async claim(tenantId: string, kind: LifecycleEmailKind, now: Date): Promise<{ id: string } | null> {
    try {
      return await runUnscoped(() =>
        this.prisma.tenantLifecycleEmail.create({ data: { tenantId, kind, sentAt: now }, select: { id: true } }),
      );
    } catch (err) {
      if ((err as { code?: string } | null)?.code === "P2002") return null;
      throw err;
    }
  }

  private async deliver(
    kind: LifecycleEmailKind,
    t: LifecycleTenant,
    owner: { id: string; email: string; firstName: string | null },
    now: Date,
  ): Promise<{ success: boolean; error?: string; skipped?: boolean }> {
    const base = appBaseUrl((k) => this.config.get<string>(k));
    const common = { to: owner.email, firstName: owner.firstName ?? null, tenantName: t.name };
    if (kind === "verify_email") {
      // The same mechanism as the panel's resend: a new token, the old link stops working.
      const { token } = await runUnscoped(() => mintEmailVerificationToken(this.prisma, owner.id, now));
      return this.email.sendVerifyEmailReminder({ ...common, verifyUrl: verifyEmailUrl(base, token) });
    }
    const shareUrl = `${base}/dashboard/compartir`;
    const unsubscribe = this.nudges.unsubscribeFor(owner.id);
    if (kind === "share_link") {
      return this.email.sendShareLinkTip({
        ...common,
        ...unsubscribe,
        bookingUrl: salonPublicUrlFromEnv(t.slug, t.customDomain),
        shareUrl,
      });
    }
    return this.email.sendFirstBookingTips({
      ...common,
      ...unsubscribe,
      shareUrl,
      testBookingUrl: `${base}/dashboard/onboarding`,
    });
  }
}
