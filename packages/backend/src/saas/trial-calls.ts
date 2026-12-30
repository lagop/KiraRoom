import { BadRequestException, Controller, Get, Injectable, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsOptional, Matches } from "class-validator";
import { addDays, salonToday } from "../analytics/analytics-metrics";
import { salonInstant } from "../appointments/salon-time";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { PrismaService } from "../common/prisma/prisma.service";
import { leftAt } from "../onboarding/founder-letters.service";
import { SaasOwner } from "./decorators/saas-owner.decorator";
import { SaasOwnerGuard } from "./guards/saas-owner.guard";
import { NOT_PLATFORM_TENANT_WHERE } from "./platform-tenant";
import { CONSOLE_TIME_ZONE } from "./platform-metrics";
import { COUNTABLE_TENANT_WHERE } from "./saas.constants";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_DAYS = 30;

export class TrialCallsQueryDto {
  /** First day the trial may have ended ("YYYY-MM-DD", Spain's days). */
  @IsOptional()
  @Matches(DAY, { message: "Indica la fecha como AAAA-MM-DD." })
  from?: string;

  /** Last day, included. */
  @IsOptional()
  @Matches(DAY, { message: "Indica la fecha como AAAA-MM-DD." })
  to?: string;
}

export interface TrialCall {
  id: string;
  name: string;
  city: string | null;
  /** The salon's, or its owner's own. */
  phone: string | null;
  owner: { name: string; email: string | null; lastLoginAt: Date | null } | null;
  /** The day it lost its plan: its trial's end, or its courtesy's. */
  endedAt: Date;
  /** Still in the days of margin after the trial: everything works yet. */
  inGrace: boolean;
  /** What it did with KiraRoom: who really used it is called first. */
  appointments: number;
  clients: number;
  /** Its owner asked for no advice by email: said, so the call is a careful one. */
  noTips: boolean;
}

/**
 * «Para llamar»: the salons whose trial ended and that never paid, with their
 * phone. The rule is the founder's letters' (founder-letters.service.ts): not
 * a salon that asked to be deleted, is blocked, KiraRoom's own, or has a
 * courtesy plan.
 */
@Injectable()
export class TrialCallsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: TrialCallsQueryDto, now: Date = new Date()): Promise<{ from: string; to: string; salons: TrialCall[] }> {
    const to = query.to ?? salonToday(CONSOLE_TIME_ZONE, now);
    const from = query.from ?? addDays(to, -DEFAULT_DAYS);
    if (from > to) throw new BadRequestException("La primera fecha no puede ser posterior a la última.");
    const since = salonInstant(from, "00:00", CONSOLE_TIME_ZONE);
    const dayAfter = salonInstant(addDays(to, 1), "00:00", CONSOLE_TIME_ZONE);
    // Never what has not ended yet.
    const until = dayAfter < now ? dayAfter : now;
    const range = { gte: since, lte: until };
    const found = await this.prisma.tenant.findMany({
      where: {
        ...NOT_PLATFORM_TENANT_WHERE,
        ...COUNTABLE_TENANT_WHERE,
        OR: [{ trialEnd: range }, { cancelledAt: range }],
        firstPaidAt: null,
        stripeSubscriptionId: null,
        subscriptionStatus: { in: ["trialing", "cancelled"] },
        blockedAt: null,
        anonymizedAt: null,
        deletionRequestedAt: null,
        courtesyPlan: null,
      },
      select: {
        id: true,
        name: true,
        city: true,
        phone: true,
        trialEnd: true,
        cancelledAt: true,
        subscriptionStatus: true,
        users: {
          where: { role: "owner", isActive: true },
          orderBy: { createdAt: "asc" },
          take: 1,
          select: { firstName: true, lastName: true, email: true, phone: true, lastLoginAt: true, productTipsOptOutAt: true },
        },
        _count: { select: { appointments: { where: { isTest: false } }, clients: true } },
      },
      take: 500,
    });
    const salons: TrialCall[] = [];
    for (const t of found) {
      // Cancelled by hand half-way through its trial: that day it left.
      const endedAt =
        t.subscriptionStatus === "cancelled" && t.cancelledAt && t.trialEnd && t.cancelledAt < t.trialEnd
          ? t.cancelledAt
          : leftAt(t);
      if (!endedAt || endedAt < since || endedAt >= dayAfter || endedAt > now) continue;
      const owner = t.users[0];
      salons.push({
        id: t.id,
        name: t.name,
        city: t.city,
        phone: t.phone?.trim() || owner?.phone?.trim() || null,
        owner: owner
          ? {
              name: [owner.firstName, owner.lastName].filter(Boolean).join(" "),
              email: owner.email,
              lastLoginAt: owner.lastLoginAt,
            }
          : null,
        endedAt,
        inGrace: t.subscriptionStatus === "trialing",
        appointments: t._count.appointments,
        clients: t._count.clients,
        noTips: !!owner?.productTipsOptOutAt,
      });
    }
    salons.sort((a, b) => b.endedAt.getTime() - a.endedAt.getTime());
    return { from, to, salons };
  }
}

@ApiTags("SaaS Management")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, SaasOwnerGuard)
@SaasOwner()
@Controller("platform/trial-calls")
export class TrialCallsController {
  constructor(private readonly calls: TrialCallsService) {}

  @Get()
  @ApiOperation({ summary: "Salons whose trial ended unpaid, with their phone (SaaS Owner only)" })
  list(@Query() query: TrialCallsQueryDto) {
    return this.calls.list(query);
  }
}
