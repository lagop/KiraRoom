import { Injectable } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { PrismaService } from "../../common/prisma/prisma.service";
import { runUnscoped } from "../../common/tenancy/tenant.context";
import { addDays, salonToday } from "../../analytics/analytics-metrics";
import { salonInstant } from "../../appointments/salon-time";
import { NOT_TEST_APPOINTMENT } from "../../onboarding/test-booking";
import { AiSpendService } from "../../platform/ai-spend.service";
import { ActivationFunnelService } from "../activation-funnel.service";
import { CONSOLE_TIME_ZONE, PAYING_TENANT_WHERE } from "../platform-metrics";
import { COUNTABLE_TENANT_WHERE } from "../saas.constants";
import { BriefingSignal, briefingSignals, QUIET_DAYS, SUPPORT_WAITING_HOURS } from "./briefing-signals";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The figures of the day. No client of any salon is in here, by design. */
export interface BriefingFacts {
  generatedAt: string;
  /** Today on the Madrid calendar, YYYY-MM-DD. */
  day: string;
  /** What happened yesterday (Madrid). */
  yesterday: { signups: number; firstPayments: number; cancellations: number; confirmedLeads: number };
  totals: { paying: number; trialing: number; pastDue: number; supportOpen: number };
  aiSpend: { period: string; spentUsd: number; limitUsd: number; percent: number; topSalons: { id: string; name: string; usd: number }[] };
  /** The salons that need a look, most urgent first. */
  signals: BriefingSignal[];
}

/** Where the owner of a salon can be written to; only for the email, never for the model. */
export interface BriefingContact {
  email: string;
  /** She unsubscribed from KiraRoom's tips: no commercial email to her. */
  noTips: boolean;
}

/** Reads the daily briefing's figures. Reads only: it changes nothing. */
@Injectable()
export class OwnerBriefingDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly funnel: ActivationFunnelService,
    private readonly aiSpend: AiSpendService,
  ) {}

  async build(now: Date = new Date()): Promise<BriefingFacts> {
    const day = salonToday(CONSOLE_TIME_ZONE, now);
    const yesterday = {
      gte: salonInstant(addDays(day, -1), "00:00", CONSOLE_TIME_ZONE),
      lt: salonInstant(day, "00:00", CONSOLE_TIME_ZONE),
    };
    const inUse = { blockedAt: null, subscriptionStatus: { in: ["trialing" as const, "active" as const, "past_due" as const] } };

    return runUnscoped(async () => {
      const [salons, billing, spend] = await Promise.all([
        this.funnel.loadWhere(inUse),
        this.prisma.tenant.findMany({
          where: { ...COUNTABLE_TENANT_WHERE, ...inUse },
          select: {
            id: true,
            stripeSubscriptionId: true,
            trialEnd: true,
            paymentFailedAt: true,
            gracePeriodEndsAt: true,
            subscriptionCancelAt: true,
          },
        }),
        this.aiSpend.summary(now),
      ]);
      const inSalons = { tenantId: { in: billing.map((t) => t.id) } };

      const [recent, waiting, supportOpen, paying, trialing, pastDue, signups, firstPayments, cancellations, confirmedLeads] =
        await Promise.all([
          this.prisma.appointment.groupBy({
            by: ["tenantId"],
            where: { ...inSalons, ...NOT_TEST_APPOINTMENT, createdAt: { gte: new Date(now.getTime() - QUIET_DAYS * DAY_MS) } },
            _count: { _all: true },
          }),
          this.prisma.bugReport.groupBy({
            by: ["tenantId"],
            where: {
              ...inSalons,
              status: "open",
              createdAt: { lt: new Date(now.getTime() - SUPPORT_WAITING_HOURS * 3_600_000) },
            },
            _count: { _all: true },
          }),
          this.prisma.bugReport.count({ where: { status: "open" } }),
          this.prisma.tenant.count({ where: PAYING_TENANT_WHERE }),
          this.prisma.tenant.count({ where: { ...COUNTABLE_TENANT_WHERE, subscriptionStatus: "trialing" } }),
          this.prisma.tenant.count({ where: { ...COUNTABLE_TENANT_WHERE, blockedAt: null, subscriptionStatus: "past_due" } }),
          this.prisma.tenant.count({ where: { ...COUNTABLE_TENANT_WHERE, createdAt: yesterday } }),
          this.prisma.tenant.count({ where: { ...COUNTABLE_TENANT_WHERE, firstPaidAt: yesterday } }),
          // A trial that ran out is not a cancellation: only salons that had paid.
          this.prisma.tenant.count({
            where: { ...COUNTABLE_TENANT_WHERE, cancelledAt: yesterday, firstPaidAt: { not: null } },
          }),
          this.prisma.marketingLead.count({ where: { confirmedAt: yesterday } }),
        ]);

      const billingOf = new Map(billing.map((t) => [t.id, t]));
      const recentOf = new Map(recent.map((r) => [r.tenantId, r._count._all]));
      const waitingOf = new Map(waiting.map((r) => [r.tenantId, r._count._all]));
      const signals = briefingSignals(
        salons.flatMap((t) => {
          const b = billingOf.get(t.id);
          if (!b) return []; // changed between the two reads: tomorrow
          return [
            {
              id: t.id,
              name: t.name,
              createdAt: t.createdAt,
              subscriptionStatus: t.subscriptionStatus,
              hasSubscription: !!b.stripeSubscriptionId,
              trialEnd: b.trialEnd,
              paymentFailedAt: b.paymentFailedAt,
              gracePeriodEndsAt: b.gracePeriodEndsAt,
              subscriptionCancelAt: b.subscriptionCancelAt,
              lastLoginAt: t.lastLoginAt,
              recentAppointments: recentOf.get(t.id) ?? 0,
              steps: t.steps,
              supportWaiting: waitingOf.get(t.id) ?? 0,
            },
          ];
        }),
        now,
      );

      return {
        generatedAt: now.toISOString(),
        day,
        yesterday: { signups, firstPayments, cancellations, confirmedLeads },
        totals: { paying, trialing, pastDue, supportOpen },
        aiSpend: {
          period: spend.period,
          spentUsd: spend.spentUsd,
          limitUsd: spend.limitUsd,
          percent: spend.percent,
          topSalons: spend.topSalons.map((t) => ({ id: t.tenantId, name: t.name, usd: t.usd })),
        },
        signals,
      };
    });
  }

  /** The owners' addresses of these salons. One whose email bounces is left out. */
  async contacts(salonIds: string[]): Promise<Map<string, BriefingContact>> {
    const out = new Map<string, BriefingContact>();
    if (salonIds.length === 0) return out;
    const owners = await runUnscoped(async () =>
      this.prisma.user.findMany({
        where: { tenantId: { in: salonIds }, role: UserRole.owner, isActive: true, emailBouncedAt: null },
        select: { tenantId: true, email: true, productTipsOptOutAt: true },
        orderBy: { createdAt: "asc" },
      }),
    );
    for (const o of owners) {
      if (!out.has(o.tenantId)) out.set(o.tenantId, { email: o.email, noTips: !!o.productTipsOptOutAt });
    }
    return out;
  }
}
