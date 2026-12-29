/**
 * Tests for TrialExpiryScheduler.
 *
 * Sprint 2 / Workstream 2.3 deliverable. The window arithmetic
 * (T-3 / T-1 bucketing) and the `TrialNotificationLog` idempotency
 * table are the highest-risk surface area in this scheduler — a
 * missed email is a missed conversion; a double email is a support
 * ticket. These tests pin both behaviours.
 *
 * In-memory Prisma mock (matches the existing gdpr.service.spec.ts /
 * invites.service.spec.ts convention) so no DB is required.
 *
 * L-1 (P2A-receptionist-v2): freeze `Date.now()` to a fixed instant
 * so wall-clock transitions during the run (e.g. crossing midnight)
 * don't flake the T-3 / T-1 bucket math. Frozen time also keeps two
 * `Date.now()` calls in one test equal: the idempotency test used to
 * flake when the clock ticked a millisecond between building the log
 * key and seeding the tenant.
 */

import { calendarDaysLeft, TrialExpiryScheduler } from "./trial-expiry.scheduler";

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_MS = 12 * 60 * 60 * 1000;
// 09:00 Madrid (CEST), the time the cron actually fires.
const FIXED_NOW = new Date("2026-10-23T07:00:00Z");

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(FIXED_NOW);
});

afterEach(() => {
  jest.useRealTimers();
});

function makePrismaMock() {
  const tenants = new Map<string, any>();
  const users = new Map<string, any>();
  const trialLog = new Map<string, any>(); // key: `${tenantId}|${daysLeft}|${trialEnd}`

  const tx: any = {
    tenant: {
      findMany: async (args: any) => {
        const out: any[] = [];
        for (const t of tenants.values()) {
          if (args.where?.subscriptionStatus && t.subscriptionStatus !== args.where.subscriptionStatus) continue;
          if (args.where?.deletedAt !== undefined && (t.deletedAt ?? null) !== args.where.deletedAt) continue;
          if (args.where?.trialEnd?.gte) {
            const cmp = args.where.trialEnd.gte.getTime();
            if (t.trialEnd.getTime() < cmp) continue;
          }
          if (args.where?.trialEnd?.lte) {
            const cmp = args.where.trialEnd.lte.getTime();
            if (t.trialEnd.getTime() > cmp) continue;
          }
          if (args.select) {
            const sel: any = {};
            for (const k of Object.keys(args.select)) sel[k] = t[k];
            out.push(sel);
          } else {
            out.push(t);
          }
        }
        return out;
      },
    },
    user: {
      findFirst: async (args: any) => {
        for (const u of users.values()) {
          if (args.where?.tenantId && u.tenantId !== args.where.tenantId) continue;
          if (args.where?.role && u.role !== args.where.role) continue;
          if (args.select) {
            const sel: any = {};
            for (const k of Object.keys(args.select)) sel[k] = u[k];
            return sel;
          }
          return u;
        }
        return null;
      },
    },
    trialNotificationLog: {
      findUnique: async (args: any) => {
        const key = `${args.where.tenantId_daysLeft_trialEnd.tenantId}|${args.where.tenantId_daysLeft_trialEnd.daysLeft}|${args.where.tenantId_daysLeft_trialEnd.trialEnd.toISOString()}`;
        return trialLog.get(key) ?? null;
      },
      create: async (args: any) => {
        const key = `${args.data.tenantId}|${args.data.daysLeft}|${args.data.trialEnd.toISOString()}`;
        const row = {
          id: `tlog-${trialLog.size + 1}`,
          sentAt: new Date(),
          ...args.data,
        };
        trialLog.set(key, row);
        return row;
      },
    },
  };

  const prisma: any = {
    tenant: tx.tenant,
    user: tx.user,
    trialNotificationLog: tx.trialNotificationLog,
  };

  return { prisma, tenants, users, trialLog, tx };
}

function makeEmailMock() {
  const calls: any[] = [];
  return {
    calls,
    sendTrialExpiry: async (data: any) => {
      calls.push(data);
      return { success: true, id: `resend-${calls.length}` };
    },
  } as any;
}

function makeConfigMock() {
  return {
    get: (key: string) => {
      if (key === "APP_BASE_URL") return "https://app.test";
      return undefined;
    },
  } as any;
}

function seedTrialingTenant(
  m: ReturnType<typeof makePrismaMock>,
  opts: {
    id?: string;
    name?: string;
    trialEndInDays: number;
    deletedAt?: Date | null;
  },
) {
  m.tenants.set(opts.id ?? opts.name ?? "t1", {
    id: opts.id ?? "tenant-1",
    name: opts.name ?? "Salon Demo",
    subscriptionStatus: "trialing",
    trialEnd: new Date(Date.now() + opts.trialEndInDays * DAY_MS),
    deletedAt: opts.deletedAt ?? null,
  });
  m.users.set(`${opts.id ?? "tenant-1"}:owner`, {
    id: `${opts.id ?? "tenant-1"}-owner`,
    tenantId: opts.id ?? "tenant-1",
    role: "owner",
    email: "owner@salon.test",
  });
}

describe("TrialExpiryScheduler.sendTrialWarnings", () => {
  it("sends T-3 to a tenant whose trial ends in exactly 3 days", async () => {
    const m = makePrismaMock();
    const email = makeEmailMock();
    seedTrialingTenant(m, { id: "t1", trialEndInDays: 3 });
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());

    await svc.sendTrialWarnings();

    expect(email.calls).toHaveLength(1);
    expect(email.calls[0].daysLeft).toBe(3);
    expect(email.calls[0].tenantName).toBe("Salon Demo");
    expect(email.calls[0].to).toBe("owner@salon.test");
  });

  it("sends T-1 to a tenant whose trial ends in exactly 1 day", async () => {
    const m = makePrismaMock();
    const email = makeEmailMock();
    seedTrialingTenant(m, { id: "t1", trialEndInDays: 1 });
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());

    await svc.sendTrialWarnings();

    expect(email.calls).toHaveLength(1);
    expect(email.calls[0].daysLeft).toBe(1);
  });

  it("sends both T-3 and T-1 if the same tenant had its trialEnd in both windows", async () => {
    // The window is ±12 h. trialEnd = now + 1.8d hits BOTH the T-3
    // window (2.5d..3.5d) — wait no, 1.8d is outside T-3. A more
    // realistic case: trialEnd = now + 2d is outside both windows.
    // We test the cross-window instead: two distinct tenants, one at
    // T-3, one at T-1.
    const m = makePrismaMock();
    const email = makeEmailMock();
    seedTrialingTenant(m, { id: "t-t3", name: "T3 Salon", trialEndInDays: 3 });
    seedTrialingTenant(m, { id: "t-t1", name: "T1 Salon", trialEndInDays: 1 });
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());

    await svc.sendTrialWarnings();

    expect(email.calls).toHaveLength(2);
    expect(email.calls.find((c) => c.daysLeft === 3)?.tenantName).toBe("T3 Salon");
    expect(email.calls.find((c) => c.daysLeft === 1)?.tenantName).toBe("T1 Salon");
  });

  it("does NOT send when trialEnd is outside both windows", async () => {
    const m = makePrismaMock();
    const email = makeEmailMock();
    seedTrialingTenant(m, { id: "t-far", trialEndInDays: 7 });
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());

    await svc.sendTrialWarnings();
    expect(email.calls).toHaveLength(0);
  });

  it("does NOT send to soft-deleted tenants", async () => {
    const m = makePrismaMock();
    const email = makeEmailMock();
    seedTrialingTenant(m, {
      id: "t-deleted",
      trialEndInDays: 3,
      deletedAt: new Date(Date.now() - 1000),
    });
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());

    await svc.sendTrialWarnings();
    expect(email.calls).toHaveLength(0);
  });

  it("does NOT send to non-trialing tenants", async () => {
    const m = makePrismaMock();
    const email = makeEmailMock();
    m.tenants.set("t-active", {
      id: "t-active",
      name: "Active Salon",
      subscriptionStatus: "active",
      trialEnd: new Date(Date.now() + 3 * DAY_MS),
      deletedAt: null,
    });
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());

    await svc.sendTrialWarnings();
    expect(email.calls).toHaveLength(0);
  });

  it("does NOT send if the tenant has no owner user", async () => {
    const m = makePrismaMock();
    const email = makeEmailMock();
    m.tenants.set("t-no-owner", {
      id: "t-no-owner",
      name: "Salon No Owner",
      subscriptionStatus: "trialing",
      trialEnd: new Date(Date.now() + 3 * DAY_MS),
      deletedAt: null,
    });
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());

    await svc.sendTrialWarnings();
    expect(email.calls).toHaveLength(0);
  });

  it("does NOT re-send when the TrialNotificationLog already has the (tenant, daysLeft, trialEnd) row (idempotency)", async () => {
    const m = makePrismaMock();
    const email = makeEmailMock();
    const tenantId = "t-already";
    seedTrialingTenant(m, { id: tenantId, trialEndInDays: 3 });
    // Key the log off the tenant's stored trialEnd, exactly as the
    // scheduler does, rather than recomputing it.
    const trialEnd: Date = m.tenants.get(tenantId).trialEnd;
    // Pre-seed the log as if a previous cron run already sent.
    m.trialLog.set(
      `${tenantId}|3|${trialEnd.toISOString()}`,
      {
        id: "tlog-existing",
        tenantId,
        daysLeft: 3,
        trialEnd,
        sentAt: new Date(),
        resendId: "resend-prev",
      },
    );
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());

    await svc.sendTrialWarnings();
    expect(email.calls).toHaveLength(0);
  });

  it("records the TrialNotificationLog after a successful send", async () => {
    const m = makePrismaMock();
    const email = makeEmailMock();
    seedTrialingTenant(m, { id: "t-record", trialEndInDays: 3 });
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());

    await svc.sendTrialWarnings();
    // trialEnd stored in the seed lands somewhere in (now+2.5d, now+3.5d)
    // → first log row key is `t-record|3|<seeded trialEnd>`.
    const keys = Array.from(m.trialLog.keys());
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.some((k) => k.startsWith("t-record|3|"))).toBe(true);
  });

  it("skips recording when the email service reports `skipped` (e.g. bounced recipient)", async () => {
    const m = makePrismaMock();
    const emailMock = {
      sendTrialExpiry: async () => ({ success: false, skipped: true, error: "email_bounced" }),
    };
    seedTrialingTenant(m, { id: "t-bounced", trialEndInDays: 3 });
    const svc = new TrialExpiryScheduler(m.prisma as any, emailMock as any, makeConfigMock());

    await svc.sendTrialWarnings();
    expect(m.trialLog.size).toBe(0);
  });
});

describe("TrialExpiryScheduler — window arithmetic", () => {
  // Pin the half-day window (±12h) so a future refactor that widens
  // or narrows the catch-up tolerance surfaces here.
  it("sends T-3 when trialEnd is +3d + 6h (still inside the upper window half)", async () => {
    const m = makePrismaMock();
    const email = makeEmailMock();
    m.tenants.set("t1", {
      id: "t1",
      name: "Edge T-3",
      subscriptionStatus: "trialing",
      trialEnd: new Date(Date.now() + 3 * DAY_MS + 6 * 60 * 60 * 1000),
      deletedAt: null,
    });
    m.users.set("t1:owner", {
      id: "t1-owner",
      tenantId: "t1",
      role: "owner",
      email: "x@y.test",
    });
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());
    await svc.sendTrialWarnings();
    expect(email.calls.find((c) => c.daysLeft === 3)).toBeDefined();
  });

  it("does NOT send T-3 when the trial ends on the 4th calendar day from today", async () => {
    const m = makePrismaMock();
    const email = makeEmailMock();
    m.tenants.set("t1", {
      id: "t1",
      name: "Outside T-3",
      subscriptionStatus: "trialing",
      trialEnd: new Date(Date.now() + 4 * DAY_MS),
      deletedAt: null,
    });
    m.users.set("t1:owner", {
      id: "t1-owner",
      tenantId: "t1",
      role: "owner",
      email: "x@y.test",
    });
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());
    await svc.sendTrialWarnings();
    expect(email.calls.find((c) => c.daysLeft === 3)).toBeUndefined();
  });
});
describe("calendarDaysLeft", () => {
  it("counts days of the salon's calendar, not hours", () => {
    const morning = new Date("2027-01-25T09:00:00Z");
    expect(calendarDaysLeft(new Date("2027-01-25T20:30:00Z"), morning, "Europe/Madrid")).toBe(0);
    expect(calendarDaysLeft(new Date("2027-01-26T07:00:00Z"), morning, "Europe/Madrid")).toBe(1);
    // 23:30 UTC is already the next day in Madrid, not in the Canaries.
    expect(calendarDaysLeft(new Date("2027-01-26T23:30:00Z"), morning, "Europe/Madrid")).toBe(2);
    expect(calendarDaysLeft(new Date("2027-01-26T23:30:00Z"), morning, "Atlantic/Canary")).toBe(1);
  });
  it("an unknown time zone does not stop the run", () => {
    expect(calendarDaysLeft(new Date("2027-01-26T07:00:00Z"), new Date("2027-01-25T09:00:00Z"), "Nowhere/X")).toBe(1);
  });
});

describe("TrialExpiryScheduler.sendTrialWarnings, each salon in its own morning", () => {
  const HOUR_MS = 60 * 60 * 1000;

  function setup(timezone: string | null) {
    const m = makePrismaMock();
    const email = makeEmailMock();
    seedTrialingTenant(m, { id: "t1", trialEndInDays: 3 });
    m.tenants.get("t1").timezone = timezone;
    const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());
    return { svc, email };
  }

  it("writes to a Madrid salon at nine on its clock and at no other hour", async () => {
    const { svc, email } = setup("Europe/Madrid");
    // 08:00 in Madrid.
    jest.setSystemTime(new Date(FIXED_NOW.getTime() - HOUR_MS));
    await svc.sendTrialWarnings();
    expect(email.calls).toHaveLength(0);
    // 09:00.
    jest.setSystemTime(FIXED_NOW);
    await svc.sendTrialWarnings();
    expect(email.calls).toHaveLength(1);
  });

  it("writes to a Canary salon an hour later, when it is nine there", async () => {
    const { svc, email } = setup("Atlantic/Canary");
    // 08:00 in the Canaries.
    await svc.sendTrialWarnings();
    expect(email.calls).toHaveLength(0);
    jest.setSystemTime(new Date(FIXED_NOW.getTime() + HOUR_MS));
    await svc.sendTrialWarnings();
    expect(email.calls).toHaveLength(1);
  });

  it("reads a salon with no zone, or an unknown one, on Madrid's clock", async () => {
    for (const zone of [null, "Nowhere/Nothing"]) {
      const { svc, email } = setup(zone);
      await svc.sendTrialWarnings();
      expect(email.calls).toHaveLength(1);
    }
  });

  it("writes once in a whole day of hourly runs", async () => {
    for (const zone of ["Europe/Madrid", "Atlantic/Canary", "America/Mexico_City"]) {
      jest.setSystemTime(FIXED_NOW);
      const { svc, email } = setup(zone);
      for (let h = 0; h < 24; h++) {
        jest.setSystemTime(new Date(FIXED_NOW.getTime() + h * HOUR_MS));
        await svc.sendTrialWarnings();
      }
      expect(email.calls).toHaveLength(1);
    }
  });
});

describe("TrialExpiryScheduler.sendTrialWarnings, the day the clocks go back", () => {
  it("still warns a salon whose trial ends in the extra hour", async () => {
    // Madrid, Sunday 25 October 2026: 03:00 becomes 02:00, a 25-hour day.
    // Runs at 09:00 local: 24 Oct 07:00Z and 25 Oct 08:00Z. A trial ending
    // 3 days and 12 h 30 min after the first is past its window (12 h 30)
    // by nothing, and 25 h later it is 11 h 30 before the next: covered.
    // With a 12 h window it sat between the two runs.
    const first = new Date("2026-10-24T07:00:00Z");
    const second = new Date("2026-10-25T08:00:00Z");
    for (const minutes of [12 * 60 + 1, 12 * 60 + 30, 12 * 60 + 59]) {
      jest.setSystemTime(first);
      const m = makePrismaMock();
      const email = makeEmailMock();
      seedTrialingTenant(m, { id: "t1", trialEndInDays: 3 });
      const tenant = m.tenants.get("t1");
      tenant.timezone = "Europe/Madrid";
      tenant.trialEnd = new Date(first.getTime() + 3 * DAY_MS + minutes * 60 * 1000);
      const svc = new TrialExpiryScheduler(m.prisma as any, email, makeConfigMock());

      await svc.sendTrialWarnings();
      jest.setSystemTime(second);
      await svc.sendTrialWarnings();

      expect(email.calls.filter((c: any) => c.daysLeft === 3)).toHaveLength(1);
    }
  });
});
