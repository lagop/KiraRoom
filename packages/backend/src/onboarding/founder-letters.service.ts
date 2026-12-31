import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Cron } from "@nestjs/schedule";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../common/prisma/prisma.service";
import { runUnscoped } from "../common/tenancy/tenant.context";
import { EmailService } from "../notifications/services/email.service";
import { appBaseUrl } from "../common/app-base-url";
import { JobFailures, MonitoredJob } from "../common/ops-alerts/ops-alert-sink";
import { TRIAL_GRACE_DAYS } from "@kira/shared";
import { NOT_TEST_APPOINTMENT } from "./test-booking";
import { OnboardingNudgeService } from "./onboarding-nudge.service";
import { CLIENT_BOOKING_SOURCES, withinSendingHours } from "./trial-lifecycle-emails.service";

const DAY_MS = 24 * 3_600_000;
const BATCH = 200;
/** Each letter is looked for during two days, so a night or a short stop of the job never loses it. */
const WINDOW_DAYS = 2;
/** The recommendation is asked of a salon the program already works for. */
export const RECOMMEND_MIN_BOOKINGS = 5;

export type FounderLetterKind = "rescue_why" | "rescue_return" | "recommend";

interface LetterRule {
  kind: FounderLetterKind;
  /** Days after the salon's free access ended (leftAt), or after the first payment. */
  days: number;
  since: "trialEnd" | "firstPaidAt";
}

/**
 * On a 14-day trial: day 19 ("¿Qué te faltó?") and day 45 (another week).
 * The salon's data is kept until 63 days after the trial, so both can say it
 * is still there. The recommendation goes a month after the first payment.
 */
export const FOUNDER_LETTERS: ReadonlyArray<LetterRule> = [
  { kind: "rescue_why", days: 5, since: "trialEnd" },
  { kind: "rescue_return", days: 31, since: "trialEnd" },
  { kind: "recommend", days: 30, since: "firstPaidAt" },
];

/**
 * When a salon that never paid lost its access: the end of its trial, or of
 * the courtesy KiraRoom gave it after (its cancellation then, later than the
 * trial's margin could be). Counted from the trial, "Una semana más" reached
 * a salon the day after its courtesy ended.
 */
export function leftAt(t: { trialEnd: Date | null; cancelledAt: Date | null }): Date | null {
  if (!t.trialEnd) return t.cancelledAt;
  const margin = t.trialEnd.getTime() + (TRIAL_GRACE_DAYS + 1) * DAY_MS;
  return t.cancelledAt && t.cancelledAt.getTime() > margin ? t.cancelledAt : t.trialEnd;
}

interface LetterTenant {
  id: string;
  name: string;
  timezone: string | null;
}

/**
 * Letters from KiraRoom's founder to the owner of a salon: two when a trial
 * ended and she did not stay, one when it has been working for a month.
 *
 * Never to a salon that paid once (the two first), that asked to be
 * deleted, is blocked or is KiraRoom's own, nor to an owner who does not
 * want tips. One of each per salon: the claim is a TenantLifecycleEmail row,
 * as in TrialLifecycleEmailsService.
 */
@Injectable()
export class FounderLettersService {
  private readonly logger = new Logger(FounderLettersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly nudges: OnboardingNudgeService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  @Cron("50 * * * *")
  @MonitoredJob("FounderLettersService.hourly")
  async hourly(): Promise<number> {
    return this.run(new Date());
  }

  /** Returns how many were sent. */
  async run(now: Date): Promise<number> {
    let sent = 0;
    const failures = new JobFailures("FounderLettersService.hourly");
    for (const rule of FOUNDER_LETTERS) {
      for (const tenant of await this.candidates(rule, now)) {
        if (!withinSendingHours(now, tenant.timezone)) continue;
        try {
          if (await this.sendOne(rule.kind, tenant, now)) sent += 1;
        } catch (err) {
          this.logger.warn(`Letter ${rule.kind} for ${tenant.id} failed: ${(err as Error).message}`);
          failures.add(`${rule.kind} ${tenant.id}`, err);
        }
      }
    }
    await failures.report();
    if (sent) this.logger.log(`Founder letters: ${sent} sent`);
    return sent;
  }

  private async candidates(rule: LetterRule, now: Date): Promise<LetterTenant[]> {
    const date = {
      gt: new Date(now.getTime() - (rule.days + WINDOW_DAYS) * DAY_MS),
      lte: new Date(now.getTime() - rule.days * DAY_MS),
    };
    const state: Prisma.TenantWhereInput =
      rule.since === "trialEnd"
        ? // Never paid and no plan: the trial ended and that was it.
          { OR: [{ trialEnd: date }, { cancelledAt: date }], firstPaidAt: null, stripeSubscriptionId: null, subscriptionStatus: { in: ["trialing", "cancelled"] } }
        : { firstPaidAt: date, stripeSubscriptionId: { not: null }, subscriptionStatus: "active" };
    const found = await runUnscoped(() =>
      this.prisma.tenant.findMany({
        where: {
          ...state,
          deletedAt: null,
          blockedAt: null,
          anonymizedAt: null,
          deletionRequestedAt: null,
          isInternal: false,
          // A salon KiraRoom gives a plan to for free is not one that left.
          courtesyPlan: null,
          lifecycleEmails: { none: { kind: rule.kind } },
        },
        select: { id: true, name: true, timezone: true, trialEnd: true, cancelledAt: true },
        orderBy: { createdAt: "asc" },
        take: BATCH,
      }),
    );
    if (rule.since !== "trialEnd") return found;
    return found.filter((t) => {
      const left = leftAt(t);
      return !!left && left > date.gt && left <= date.lte;
    });
  }

  private async sendOne(kind: FounderLetterKind, tenant: LetterTenant, now: Date): Promise<boolean> {
    const owner = await runUnscoped(() =>
      this.prisma.user.findFirst({
        where: { tenantId: tenant.id, role: "owner", isActive: true },
        orderBy: { createdAt: "asc" },
        select: { id: true, email: true, firstName: true, productTipsOptOutAt: true },
      }),
    );
    if (!owner?.email || owner.productTipsOptOutAt) return false;

    let onlineBookings: number | undefined;
    if (kind === "recommend") {
      onlineBookings = await runUnscoped(() =>
        this.prisma.appointment.count({
          where: { tenantId: tenant.id, ...NOT_TEST_APPOINTMENT, source: { in: [...CLIENT_BOOKING_SOURCES] } },
        }),
      );
      if (onlineBookings < RECOMMEND_MIN_BOOKINGS) return false;
    }

    let claimId: string;
    try {
      const row = await runUnscoped(() =>
        this.prisma.tenantLifecycleEmail.create({ data: { tenantId: tenant.id, kind, sentAt: now }, select: { id: true } }),
      );
      claimId = row.id;
    } catch (err) {
      if ((err as { code?: string } | null)?.code === "P2002") return false;
      throw err;
    }

    const result = await this.email.sendFounderLetter({
      to: owner.email,
      firstName: owner.firstName,
      tenantName: tenant.name,
      kind,
      ...this.nudges.unsubscribeFor(owner.id),
      onlineBookings,
      recommendUrl: `${appBaseUrl((k) => this.config.get<string>(k))}/dashboard/recomendar`,
    });
    if (result.success) return true;
    // A bounced address keeps its claim: it is not tried again every hour.
    if (result.skipped) return false;
    await runUnscoped(() => this.prisma.tenantLifecycleEmail.deleteMany({ where: { id: claimId } }));
    throw new Error(`email not sent: ${result.error}`);
  }
}
