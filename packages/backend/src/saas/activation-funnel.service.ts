import { Injectable } from "@nestjs/common";
import { Prisma, UserRole } from "@prisma/client";
import { PrismaService } from "../common/prisma/prisma.service";
import { runUnscoped } from "../common/tenancy/tenant.context";
import { PRODUCT_EVENTS } from "../common/telemetry/product-events.service";
import { NOT_TEST_APPOINTMENT } from "../onboarding/test-booking";
import { countableTenantWhere } from "./saas.constants";
import { LeadsService } from "../growth/leads/leads.service";
import {
  ActivationFunnel,
  ActivationTenant,
  activationSteps,
  activationWindowStart,
  buildActivationFunnel,
  CLIENT_BOOKING_SOURCES,
  LINK_SHARED_BOOKING_SOURCES,
} from "./activation-funnel";

/** The salon team's logins (a client's own account is not the salon using KiraRoom). */
const TEAM_ROLES: UserRole[] = [UserRole.owner, UserRole.admin, UserRole.staff];

type MinRow = { tenantId: string | null; _min: { createdAt?: Date | null } };

/** tenantId → the first createdAt of a groupBy(_min createdAt). */
function firstByTenant(rows: MinRow[]): Map<string, Date> {
  const out = new Map<string, Date>();
  for (const r of rows) if (r.tenantId && r._min.createdAt) out.set(r.tenantId, r._min.createdAt);
  return out;
}

/** The console's activation funnel (activation-funnel.ts has the rules). */
@Injectable()
export class ActivationFunnelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
  ) {}

  async build(now: Date = new Date()): Promise<ActivationFunnel> {
    const [tenants, leads] = await Promise.all([this.load(activationWindowStart(now)), this.leads.summary()]);
    return { ...buildActivationFunnel(tenants, now), leads };
  }

  /** The salons that signed up since `since`, each with the date it reached every step. */
  async load(since: Date): Promise<ActivationTenant[]> {
    return this.loadWhere({ createdAt: { gte: since } });
  }

  /** The counted salons that match `where`, each with the date it reached every step. */
  async loadWhere(where: Prisma.TenantWhereInput): Promise<ActivationTenant[]> {
    return runUnscoped(async () => {
      const rows = await this.prisma.tenant.findMany({
        where: countableTenantWhere(where),
        select: {
          id: true,
          name: true,
          createdAt: true,
          subscriptionStatus: true,
          firstPaidAt: true,
          signupSource: true,
          heardFrom: true,
          onboardingState: { select: { finishedAt: true } },
        },
      });
      if (rows.length === 0) return [];
      const ids = rows.map((t) => t.id);
      const inTenants = { tenantId: { in: ids } };
      const appointmentsWhere = { ...inTenants, ...NOT_TEST_APPOINTMENT };

      const [shared, widgets, linkBookings, appointments, onlineBookings, logins] = await Promise.all([
        this.prisma.productEvent.groupBy({
          by: ["tenantId"],
          where: { ...inTenants, name: PRODUCT_EVENTS.BOOKING_LINK_SHARED },
          _min: { createdAt: true },
        }),
        this.prisma.widgetInstance.groupBy({ by: ["tenantId"], where: inTenants, _min: { createdAt: true } }),
        this.prisma.appointment.groupBy({
          by: ["tenantId"],
          where: { ...appointmentsWhere, source: { in: LINK_SHARED_BOOKING_SOURCES } },
          _min: { createdAt: true },
        }),
        this.prisma.appointment.groupBy({ by: ["tenantId"], where: appointmentsWhere, _min: { createdAt: true } }),
        this.prisma.appointment.groupBy({
          by: ["tenantId"],
          where: { ...appointmentsWhere, source: { in: CLIENT_BOOKING_SOURCES } },
          _min: { createdAt: true },
        }),
        this.prisma.user.groupBy({
          by: ["tenantId"],
          where: { ...inTenants, role: { in: TEAM_ROLES } },
          _max: { lastLoginAt: true },
        }),
      ]);

      const sharedAt = firstByTenant(shared as MinRow[]);
      const widgetAt = firstByTenant(widgets as MinRow[]);
      const linkBookingAt = firstByTenant(linkBookings as MinRow[]);
      const appointmentAt = firstByTenant(appointments as MinRow[]);
      const onlineAt = firstByTenant(onlineBookings as MinRow[]);
      const lastLogin = new Map<string, Date>();
      for (const l of logins) if (l._max.lastLoginAt) lastLogin.set(l.tenantId, l._max.lastLoginAt);

      return rows.map((t) => ({
        id: t.id,
        name: t.name,
        createdAt: t.createdAt,
        subscriptionStatus: String(t.subscriptionStatus),
        lastLoginAt: lastLogin.get(t.id) ?? null,
        signupSource: t.signupSource,
        heardFrom: t.heardFrom,
        steps: activationSteps({
          wizardFinishedAt: t.onboardingState?.finishedAt ?? null,
          linkSharedEventAt: sharedAt.get(t.id) ?? null,
          firstWidgetAt: widgetAt.get(t.id) ?? null,
          firstLinkBookingAt: linkBookingAt.get(t.id) ?? null,
          firstAppointmentAt: appointmentAt.get(t.id) ?? null,
          firstOnlineBookingAt: onlineAt.get(t.id) ?? null,
          firstPaidAt: t.firstPaidAt,
        }),
      }));
    });
  }
}
