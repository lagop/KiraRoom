import { GUARDS_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import {
  ACTIVATION_STEPS,
  ActivationStep,
  ActivationTenant,
  activationSteps,
  activationWindowStart,
  buildActivationFunnel,
  CLIENT_BOOKING_SOURCES,
  cohortTable,
  cohortWeeks,
  earliest,
  LINK_SHARED_BOOKING_SOURCES,
  median,
  recentSalons,
  stepMedians,
} from "./activation-funnel";
import { ActivationFunnelService } from "./activation-funnel.service";
import { ActivationFunnelController } from "./activation-funnel.controller";
import { SaasOwnerGuard } from "./guards/saas-owner.guard";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { SAAS_OWNER_KEY } from "./decorators/saas-owner.decorator";
import { SaasService } from "./saas.service";

// Wednesday 9 December 2026, 13:00 in Madrid.
const NOW = new Date("2026-12-09T12:00:00.000Z");
const H = 60 * 60 * 1000;
const D = 24 * H;

const noSteps = (): Record<ActivationStep, Date | null> => ({
  wizardDone: null,
  linkShared: null,
  firstAppointment: null,
  firstOnlineBooking: null,
  paid: null,
});

function salon(id: string, createdAt: Date, steps: Partial<Record<ActivationStep, Date>> = {}): ActivationTenant {
  return {
    id,
    name: `Salón ${id}`,
    createdAt,
    subscriptionStatus: "trialing",
    lastLoginAt: null,
    steps: { ...noSteps(), ...steps },
  };
}

describe("activation funnel: the rules", () => {
  it("earliest ignores missing dates", () => {
    const a = new Date("2026-12-01T10:00:00Z");
    const b = new Date("2026-12-02T10:00:00Z");
    expect(earliest(null, b, undefined, a)).toEqual(a);
    expect(earliest(null, undefined)).toBeNull();
  });

  it("link shared is the first of the event, a widget, or an online/widget booking (as the checklist)", () => {
    const ev = new Date("2026-12-05T10:00:00Z");
    const widget = new Date("2026-12-03T10:00:00Z");
    const booking = new Date("2026-12-04T10:00:00Z");
    const base = {
      wizardFinishedAt: null,
      linkSharedEventAt: null,
      firstWidgetAt: null,
      firstLinkBookingAt: null,
      firstAppointmentAt: null,
      firstOnlineBookingAt: null,
      firstPaidAt: null,
    };
    expect(activationSteps({ ...base, linkSharedEventAt: ev, firstWidgetAt: widget, firstLinkBookingAt: booking }).linkShared).toEqual(widget);
    expect(activationSteps({ ...base, firstLinkBookingAt: booking }).linkShared).toEqual(booking);
    expect(activationSteps(base)).toEqual(noSteps());
  });

  it("client-made bookings are online, widget and Instagram; the panel's and the importer's are not", () => {
    expect([...CLIENT_BOOKING_SOURCES].sort()).toEqual(["instagram", "online", "widget"]);
    expect(CLIENT_BOOKING_SOURCES).not.toContain("staff");
    expect([...LINK_SHARED_BOOKING_SOURCES].sort()).toEqual(["online", "widget"]);
  });

  it("cohort weeks run Monday to Sunday on the Madrid calendar, newest first", () => {
    const weeks = cohortWeeks(3, NOW);
    expect(weeks.map((w) => w.firstDay)).toEqual(["2026-12-07", "2026-11-30", "2026-11-23"]);
    expect(weeks[0].week).toBe("2026-W50");
    // Monday 00:00 in Madrid is Sunday 23:00 UTC in winter.
    expect(weeks[0].start.toISOString()).toBe("2026-12-06T23:00:00.000Z");
    expect(weeks[0].end.toISOString()).toBe("2026-12-13T23:00:00.000Z");
    expect(weeks[1].end).toEqual(weeks[0].start);
  });

  it("a Sunday night in Madrid still belongs to that week", () => {
    // Sunday 13 Dec 23:30 Madrid = 22:30 UTC.
    const weeks = cohortWeeks(1, new Date("2026-12-13T22:30:00.000Z"));
    expect(weeks[0].firstDay).toBe("2026-12-07");
  });

  it("the cohort table counts, per signup week, who reached each step and the share", () => {
    const weeks = cohortWeeks(2, NOW);
    const tenants = [
      salon("a", new Date("2026-12-07T09:00:00Z"), { wizardDone: new Date("2026-12-07T10:00:00Z"), linkShared: new Date("2026-12-08T10:00:00Z") }),
      salon("b", new Date("2026-12-08T09:00:00Z"), { wizardDone: new Date("2026-12-08T09:30:00Z") }),
      salon("c", new Date("2026-12-09T09:00:00Z")),
      salon("d", new Date("2026-12-01T09:00:00Z"), { paid: new Date("2026-12-08T09:00:00Z") }),
    ];
    const [thisWeek, lastWeek] = cohortTable(tenants, weeks);
    expect(thisWeek.signups).toBe(3);
    expect(thisWeek.steps.wizardDone).toEqual({ count: 2, percent: 66.67 });
    expect(thisWeek.steps.linkShared).toEqual({ count: 1, percent: 33.33 });
    expect(thisWeek.steps.paid).toEqual({ count: 0, percent: 0 });
    expect(lastWeek.signups).toBe(1);
    expect(lastWeek.steps.paid).toEqual({ count: 1, percent: 100 });
    const empty = cohortTable([], weeks)[0];
    expect(empty.signups).toBe(0);
    expect(empty.steps.wizardDone).toEqual({ count: 0, percent: null });
  });

  it("median of odd and even samples", () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 10])).toBe(3.5);
  });

  it("medians are hours from signup, over the salons that reached the step", () => {
    const t0 = new Date("2026-12-01T09:00:00Z");
    const t1 = new Date("2026-12-02T09:00:00Z");
    const tenants = [
      salon("a", t0, { wizardDone: new Date(t0.getTime() + 1 * H), paid: new Date(t0.getTime() + 10 * D) }),
      salon("b", t1, { wizardDone: new Date(t1.getTime() + 3 * H) }),
      salon("c", t1, { wizardDone: new Date(t1.getTime() + 0.5 * H) }),
      // A backfilled date before the signup counts as 0, never negative.
      salon("d", t1, { firstAppointment: new Date(t1.getTime() - 5 * H) }),
    ];
    const m = stepMedians(tenants);
    expect(m.wizardDone).toEqual({ hours: 1, reached: 3 });
    expect(m.paid).toEqual({ hours: 240, reached: 1 });
    expect(m.firstAppointment).toEqual({ hours: 0, reached: 1 });
    expect(m.linkShared).toEqual({ hours: null, reached: 0 });
  });

  it("the recent list keeps the last 30 days, newest first, with days since signup", () => {
    const tenants = [
      salon("old", new Date(NOW.getTime() - 31 * D)),
      salon("week", new Date(NOW.getTime() - 7 * D - 2 * H), { wizardDone: new Date(NOW.getTime() - 7 * D) }),
      salon("today", new Date(NOW.getTime() - 2 * H)),
    ];
    tenants[1].lastLoginAt = new Date("2026-12-08T18:00:00Z");
    const list = recentSalons(tenants, NOW);
    expect(list.map((r) => r.id)).toEqual(["today", "week"]);
    expect(list[0].daysSinceSignup).toBe(0);
    expect(list[1].daysSinceSignup).toBe(7);
    expect(list[1].lastLoginAt).toBe("2026-12-08T18:00:00.000Z");
    expect(list[1].steps.wizardDone).toBe(new Date(NOW.getTime() - 7 * D).toISOString());
    expect(list[1].steps.paid).toBeNull();
  });

  it("the payload has 12 weeks, the steps in order, and leaves out salons older than the window", () => {
    const tenants = [salon("new", new Date(NOW.getTime() - D)), salon("ancient", new Date("2025-01-01T00:00:00Z"))];
    const f = buildActivationFunnel(tenants, NOW);
    expect(f.cohorts).toHaveLength(12);
    expect(f.steps).toEqual(ACTIVATION_STEPS);
    expect(f.cohorts.reduce((n, c) => n + c.signups, 0)).toBe(1);
    expect(f.recent.map((r) => r.id)).toEqual(["new"]);
    expect(activationWindowStart(NOW)).toEqual(cohortWeeks(12, NOW)[11].start);
  });
});

describe("ActivationFunnelService", () => {
  function fakePrisma() {
    const t0 = new Date("2026-12-01T09:00:00Z");
    return {
      tenant: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "t1",
            name: "Salón Ana",
            createdAt: t0,
            subscriptionStatus: "trialing",
            firstPaidAt: null,
            onboardingState: { finishedAt: new Date("2026-12-01T10:00:00Z") },
          },
          { id: "t2", name: "Salón Bea", createdAt: t0, subscriptionStatus: "active", firstPaidAt: new Date("2026-12-05T09:00:00Z"), onboardingState: null },
        ]),
      },
      productEvent: { groupBy: jest.fn().mockResolvedValue([{ tenantId: "t1", _min: { createdAt: new Date("2026-12-02T09:00:00Z") } }]) },
      widgetInstance: { groupBy: jest.fn().mockResolvedValue([{ tenantId: "t1", _min: { createdAt: new Date("2026-12-01T12:00:00Z") } }]) },
      appointment: {
        groupBy: jest.fn().mockImplementation(async ({ where }: any) => {
          if (where.source?.in?.includes("instagram")) return [{ tenantId: "t2", _min: { createdAt: new Date("2026-12-04T09:00:00Z") } }];
          if (where.source) return [];
          return [{ tenantId: "t2", _min: { createdAt: new Date("2026-12-03T09:00:00Z") } }];
        }),
      },
      user: { groupBy: jest.fn().mockResolvedValue([{ tenantId: "t2", _max: { lastLoginAt: new Date("2026-12-08T09:00:00Z") } }]) },
    };
  }

  it("reads only countable salons, never test bookings, and dates each step", async () => {
    const prisma = fakePrisma();
    const service = new ActivationFunnelService(prisma as any, {} as any);
    const since = new Date("2026-09-14T22:00:00Z");
    const rows = await service.load(since);

    const tenantWhere = prisma.tenant.findMany.mock.calls[0][0].where;
    expect(tenantWhere).toMatchObject({ deletedAt: null, isInternal: false, createdAt: { gte: since } });
    for (const [args] of prisma.appointment.groupBy.mock.calls) {
      expect(args.where).toMatchObject({ isTest: false, client: { isTest: false }, tenantId: { in: ["t1", "t2"] } });
    }
    expect(prisma.productEvent.groupBy.mock.calls[0][0].where.name).toBe("booking_link_shared");
    expect(prisma.user.groupBy.mock.calls[0][0].where.role).toEqual({ in: ["owner", "admin", "staff"] });

    const [ana, bea] = rows;
    expect(ana.steps.wizardDone).toEqual(new Date("2026-12-01T10:00:00Z"));
    // The widget came before the shared link.
    expect(ana.steps.linkShared).toEqual(new Date("2026-12-01T12:00:00Z"));
    expect(ana.steps.firstAppointment).toBeNull();
    expect(ana.lastLoginAt).toBeNull();
    expect(bea.steps.wizardDone).toBeNull();
    expect(bea.steps.firstAppointment).toEqual(new Date("2026-12-03T09:00:00Z"));
    expect(bea.steps.firstOnlineBooking).toEqual(new Date("2026-12-04T09:00:00Z"));
    expect(bea.steps.paid).toEqual(new Date("2026-12-05T09:00:00Z"));
    expect(bea.lastLoginAt).toEqual(new Date("2026-12-08T09:00:00Z"));
  });

  it("no salons, no further queries", async () => {
    const prisma = fakePrisma();
    prisma.tenant.findMany.mockResolvedValue([]);
    const service = new ActivationFunnelService(prisma as any, {} as any);
    expect(await service.load(new Date())).toEqual([]);
    expect(prisma.appointment.groupBy).not.toHaveBeenCalled();
  });
});

describe("GET /platform/activation", () => {
  it("is for the platform owner only", () => {
    expect(Reflect.getMetadata(PATH_METADATA, ActivationFunnelController)).toBe("platform/activation");
    expect(Reflect.getMetadata(GUARDS_METADATA, ActivationFunnelController)).toEqual([JwtAuthGuard, SaasOwnerGuard]);
    expect(Reflect.getMetadata(SAAS_OWNER_KEY, ActivationFunnelController)).toBe(true);
  });
});

describe("console progress badge", () => {
  it("does not count test appointments as the first one", async () => {
    const prisma = {
      tenant: { findFirst: jest.fn().mockResolvedValue({ id: "t1", name: "Salón Ana", openingHours: {} }) },
      service: { count: jest.fn().mockResolvedValue(1) },
      professional: { count: jest.fn().mockResolvedValue(1) },
      appointment: { count: jest.fn().mockResolvedValue(0) },
    };
    const service = Object.create(SaasService.prototype) as SaasService;
    (service as any).prisma = prisma;
    const out = await service.getTenantProgress("t1");
    expect(prisma.appointment.count).toHaveBeenCalledWith({ where: { tenantId: "t1", isTest: false, client: { isTest: false } } });
    expect(out.components.firstAppointmentCreated).toBe(false);
  });
});
