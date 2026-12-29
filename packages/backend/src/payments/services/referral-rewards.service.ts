import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../../common/prisma/prisma.service";
import { runUnscoped } from "../../common/tenancy/tenant.context";
import { MonitoredJob } from "../../common/ops-alerts/ops-alert-sink";
import { appBaseUrl } from "../../common/app-base-url";
import { normalizeEmail } from "../../auth/email-normalize";
import { EmailService } from "../../notifications/services/email.service";
import { PlatformStripeConfigService } from "../../platform/platform-stripe-config.service";
import { keyMode, livemodeOf, sameStripeMode } from "../../platform/stripe-settings";
import { marketingSiteUrl } from "../../growth/marketing-site";
import { newReferralCode, normalizeReferralCode, REFERRER_WHERE } from "../../growth/referral-code";
import { PLATFORM_BILLING_CURRENCY } from "../charge-currency";
import { planPriceCents } from "../founder-price";
import { clientText as t } from "../../translations/client-texts";
import { SubscriptionsService } from "./subscriptions.service";

/** The most free months one salon can earn in a year. */
export const MAX_REWARDS_A_YEAR = 12;
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const SIDE_SELECT = {
  id: true,
  name: true,
  plan: true,
  taxId: true,
  phone: true,
  deletedAt: true,
  blockedAt: true,
  subscriptionStatus: true,
  founderPriceCents: true,
  firstPaidAt: true,
  stripeCustomerId: true,
  stripeCustomerLivemode: true,
  stripeSubscriptionId: true,
  referredByTenantId: true,
  users: {
    where: { role: "owner" as const, isActive: true },
    orderBy: { createdAt: "asc" as const },
    select: { email: true, firstName: true },
  },
};

interface Side {
  id: string;
  name: string;
  plan: string | null;
  taxId: string | null;
  phone: string | null;
  deletedAt: Date | null;
  blockedAt: Date | null;
  subscriptionStatus: string;
  founderPriceCents: number | null;
  firstPaidAt: Date | null;
  stripeCustomerId: string | null;
  stripeCustomerLivemode: boolean | null;
  stripeSubscriptionId: string | null;
  referredByTenantId: string | null;
  users: { email: string; firstName: string | null }[];
}

const bare = (v: string | null | undefined) => (v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const digits = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "").slice(-9);
/** "ana+2@salon.es" and "ana@salon.es" are the same mailbox. */
const mailbox = (email: string) => normalizeEmail(email).replace(/\+[^@]*@/, "@");

/** Whether both salons are the same business: the same NIF, owner's mailbox or phone. Null: they are not. */
export function sameBusiness(
  a: Pick<Side, "taxId" | "phone" | "users">,
  b: Pick<Side, "taxId" | "phone" | "users">,
): "same_tax_id" | "same_email" | "same_phone" | null {
  if (bare(a.taxId) && bare(a.taxId) === bare(b.taxId)) return "same_tax_id";
  const emails = new Set(a.users.map((u) => mailbox(u.email)));
  if (b.users.some((u) => emails.has(mailbox(u.email)))) return "same_email";
  if (digits(a.phone).length === 9 && digits(a.phone) === digits(b.phone)) return "same_phone";
  return null;
}

/**
 * "Recomienda un salón": the salon that recommends and the one that comes
 * each get a month of their own plan (one location on Empresa) as credit on
 * their Stripe customer, so their next invoice is paid from it.
 *
 * It happens when the recommended salon pays its first invoice, never at
 * signup. The invoice.paid webhook calls settle() and an hourly sweep
 * repeats whatever did not finish; each side's credit has its own Stripe
 * idempotency key and is written down as it is made, so running it again
 * never credits twice.
 *
 * The recommending salon gets its month only while it has a plan of its own
 * being paid, and at most MAX_REWARDS_A_YEAR a year. The same business on
 * both sides gets nothing.
 */
@Injectable()
export class ReferralRewardsService {
  private readonly logger = new Logger(ReferralRewardsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly platformStripe: PlatformStripeConfigService,
    private readonly subscriptions: SubscriptionsService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  // ---------------------------------------------------------------- the panel

  /** The owner's page: her link and how it has gone. Only counts: what another salon pays is that salon's business. */
  async mine(tenantId: string): Promise<{
    code: string;
    url: string;
    signedUp: number;
    paying: number;
    monthsEarned: number;
    monthCents: number;
    earnsNow: boolean;
    maxPerYear: number;
  }> {
    const code = await this.codeOf(tenantId);
    return runUnscoped(async () => {
      const [salon, signedUp, paying, monthsEarned] = await Promise.all([
        this.prisma.tenant.findUniqueOrThrow({
          where: { id: tenantId },
          select: { plan: true, founderPriceCents: true, subscriptionStatus: true, stripeSubscriptionId: true },
        }),
        this.prisma.tenant.count({ where: { referredByTenantId: tenantId } }),
        this.prisma.tenant.count({ where: { referredByTenantId: tenantId, firstPaidAt: { not: null } } }),
        this.prisma.referralReward.count({ where: { referrerTenantId: tenantId, referrerCreditId: { not: null } } }),
      ]);
      return {
        code,
        url: `${marketingSiteUrl((k) => this.config.get<string>(k))}/?ref=${code}`,
        signedUp,
        paying,
        monthsEarned,
        monthCents: this.monthCents(salon),
        earnsNow: !!salon.stripeSubscriptionId && salon.subscriptionStatus !== "cancelled",
        maxPerYear: MAX_REWARDS_A_YEAR,
      };
    });
  }

  /**
   * The recommended salon's side: the month it was promised at signup, which
   * it then saw nowhere until the email. Null when nobody recommended it or
   * there is no month to come (the same business on both sides, a salon that
   * paid without a Stripe customer).
   */
  async received(tenantId: string): Promise<{ from: string; status: "pending" | "credited"; cents: number | null } | null> {
    return runUnscoped(async () => {
      const salon = await this.side(tenantId);
      if (!salon?.referredByTenantId) return null;
      const [referrer, reward] = await Promise.all([
        this.side(salon.referredByTenantId),
        this.prisma.referralReward.findUnique({ where: { tenantId } }),
      ]);
      const from = referrer?.name ?? "KiraRoom";
      if (reward?.referredCreditId) return { from, status: "credited", cents: reward.referredCents };
      if (reward && reward.status !== "pending") return null;
      // settle() would turn it down: not promised here either.
      if (referrer && sameBusiness(referrer, salon)) return null;
      return { from, status: "pending", cents: null };
    });
  }

  /** The salon's code, made the first time. */
  private async codeOf(tenantId: string): Promise<string> {
    return runUnscoped(async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const row = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { referralCode: true } });
        if (row.referralCode) return row.referralCode;
        try {
          // Only while it has none: two tabs opened at once keep the first code.
          await this.prisma.tenant.updateMany({
            where: { id: tenantId, referralCode: null },
            data: { referralCode: newReferralCode() },
          });
        } catch (err) {
          if ((err as { code?: string })?.code !== "P2002") throw err;
        }
      }
      throw new Error(`no referral code could be made for ${tenantId}`);
    });
  }

  /** Who recommends with this code, for the signup form. Null: no such code. */
  async referrerName(code: string): Promise<string | null> {
    const clean = normalizeReferralCode(code);
    if (!clean) return null;
    const row = await runUnscoped(() =>
      this.prisma.tenant.findFirst({ where: { referralCode: clean, ...REFERRER_WHERE }, select: { name: true } }),
    );
    return row?.name ?? null;
  }

  // --------------------------------------------------------------- the reward

  /** Whatever the webhook did not finish: Stripe not answering, a restart half-way. */
  @Cron("25 * * * *")
  @MonitoredJob("ReferralRewardsService.sweep")
  async sweep(): Promise<number> {
    const due = await runUnscoped(() =>
      this.prisma.tenant.findMany({
        where: {
          referredByTenantId: { not: null },
          firstPaidAt: { not: null },
          deletedAt: null,
          OR: [{ referralReward: null }, { referralReward: { status: "pending" } }],
        },
        select: { id: true },
        take: 100,
      }),
    );
    let done = 0;
    for (const { id } of due) {
      try {
        if (await this.settle(id)) done += 1;
      } catch (err) {
        this.logger.error(`Referral reward of ${id} not finished: ${(err as Error).message}`);
      }
    }
    return done;
  }

  /** Credits both salons once the recommended one has paid. True when this call finished it. */
  async settle(referredTenantId: string): Promise<boolean> {
    return runUnscoped(async () => {
      const referred = await this.side(referredTenantId);
      if (!referred?.referredByTenantId || !referred.firstPaidAt || referred.deletedAt) return false;

      const reward = await this.rewardRow(referred.id, referred.referredByTenantId);
      if (reward.status !== "pending") return false;

      const referrer = await this.side(referred.referredByTenantId);
      const same = referrer ? sameBusiness(referrer, referred) : null;
      if (same) {
        await this.prisma.referralReward.update({ where: { id: reward.id }, data: { status: "rejected", reason: same } });
        this.logger.warn(`Referral of ${referred.id} by ${referrer!.id} rejected: ${same}`);
        return false;
      }

      if (!reward.referredCreditId) {
        const credited = await this.credit(reward.id, "referred", referred);
        if (!credited) {
          // Paid with the other Stripe mode's keys (a test): nothing to credit for real.
          await this.prisma.referralReward.update({
            where: { id: reward.id },
            data: { status: "done", reason: "no_stripe_customer" },
          });
          return false;
        }
      }

      let referrerCredited = !!reward.referrerCreditId;
      let reason: string | null = null;
      if (!referrerCredited) {
        reason = await this.referrerProblem(referrer);
        if (!reason) referrerCredited = await this.credit(reward.id, "referrer", referrer!);
        if (!referrerCredited && !reason) reason = "no_stripe_customer";
      }

      const { count } = await this.prisma.referralReward.updateMany({
        where: { id: reward.id, status: "pending" },
        data: { status: "done", reason },
      });
      if (count !== 1) return false;
      await this.tell(referred, referrer, referrerCredited);
      return true;
    });
  }

  private side(id: string): Promise<Side | null> {
    return this.prisma.tenant.findUnique({ where: { id }, select: SIDE_SELECT }) as unknown as Promise<Side | null>;
  }

  private async rewardRow(tenantId: string, referrerTenantId: string) {
    const existing = await this.prisma.referralReward.findUnique({ where: { tenantId } });
    if (existing) return existing;
    try {
      return await this.prisma.referralReward.create({ data: { tenantId, referrerTenantId } });
    } catch (err) {
      if ((err as { code?: string })?.code !== "P2002") throw err;
      return this.prisma.referralReward.findUniqueOrThrow({ where: { tenantId } });
    }
  }

  /** Why the recommending salon gets no month now, or null when it does. */
  private async referrerProblem(referrer: Side | null): Promise<string | null> {
    if (!referrer || referrer.deletedAt || referrer.blockedAt) return "referrer_gone";
    if (!referrer.stripeSubscriptionId || !["active", "past_due"].includes(referrer.subscriptionStatus)) {
      return "referrer_without_plan";
    }
    const lastYear = await this.prisma.referralReward.count({
      where: {
        referrerTenantId: referrer.id,
        referrerCreditId: { not: null },
        createdAt: { gte: new Date(Date.now() - YEAR_MS) },
      },
    });
    return lastYear >= MAX_REWARDS_A_YEAR ? "year_limit" : null;
  }

  private monthCents(salon: { plan: string | null; founderPriceCents: number | null }): number {
    const plan = this.subscriptions.plans[this.subscriptions.normalizePlan(salon.plan)];
    return planPriceCents(plan, salon);
  }

  /** A month of the salon's plan as credit on its Stripe customer. False without a customer in this Stripe mode. */
  private async credit(rewardId: string, who: "referred" | "referrer", salon: Side): Promise<boolean> {
    const stripe = this.platformStripe.client();
    if (!stripe) throw new Error("Stripe is not configured");
    const livemode = livemodeOf(keyMode(this.platformStripe.current().secretKey));
    if (!salon.stripeCustomerId || !sameStripeMode(salon.stripeCustomerLivemode, livemode)) return false;
    const cents = this.monthCents(salon);
    const transaction = await stripe.customers.createBalanceTransaction(
      salon.stripeCustomerId,
      {
        // Negative: KiraRoom owes it to the salon, and the next invoice takes it.
        amount: -cents,
        currency: PLATFORM_BILLING_CURRENCY,
        description: t("subscription.referral.creditLine"),
        metadata: { kind: "referral", rewardId, tenantId: salon.id },
      },
      { idempotencyKey: `referral:${rewardId}:${who}` },
    );
    await this.prisma.referralReward.update({
      where: { id: rewardId },
      data:
        who === "referred"
          ? { referredCents: cents, referredCreditId: transaction.id }
          : { referrerCents: cents, referrerCreditId: transaction.id },
    });
    this.logger.log(`Referral ${rewardId}: ${cents} cents of credit to ${salon.id} (${who})`);
    return true;
  }

  /** Both owners, by email. Best effort: the credit is already there. */
  private async tell(referred: Side, referrer: Side | null, referrerCredited: boolean): Promise<void> {
    const billingUrl = `${appBaseUrl((k) => this.config.get<string>(k))}/dashboard/billing`;
    const send = async (to: Side, otherSalon: string, kind: "referred" | "referrer") => {
      const owner = to.users[0];
      if (!owner?.email) return;
      try {
        await this.email.sendReferralReward({
          to: owner.email,
          firstName: owner.firstName,
          kind,
          otherSalon,
          monthCents: this.monthCents(to),
          billingUrl,
        });
      } catch (err) {
        this.logger.warn(`Referral email to ${to.id} not sent: ${(err as Error).message}`);
      }
    };
    await send(referred, referrer?.name ?? "KiraRoom", "referred");
    if (referrer && referrerCredited) await send(referrer, referred.name, "referrer");
  }
}
