import { BillingScheduler } from "./billing.scheduler";
import { ReadOnlyNoticeService } from "./read-only-notice.service";
import { SubscriptionsService } from "./services/subscriptions.service";
import { PaymentsController } from "./payments.controller";

/**
 * The owner is emailed the day the account becomes read-only: when the
 * trial ends without a plan and when the subscription is cancelled. Before,
 * only a failed payment sent anything; a trial that ran out locked the
 * panel without a word. Each email goes once, to whoever made the change.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function trialPrisma(tenants: any[]) {
  const rows = new Map(tenants.map((t) => [t.id, { ...t }]));
  return {
    rows,
    tenant: {
      findMany: jest.fn(async (args: any) =>
        [...rows.values()].filter(
          (t) =>
            t.subscriptionStatus === args.where.subscriptionStatus &&
            // The query's OR: subscribed and past trialEnd, or past the margin.
            (args.where.OR as any[]).some(
              (c) =>
                t.trialEnd < c.trialEnd.lt &&
                (c.stripeSubscriptionId?.not !== null || !!t.stripeSubscriptionId),
            ) &&
            !t.deletedAt,
        ),
      ),
      updateMany: jest.fn(async (args: any) => {
        const t = rows.get(args.where.id);
        if (!t || t.subscriptionStatus !== args.where.subscriptionStatus || t.deletedAt) return { count: 0 };
        Object.assign(t, args.data);
        return { count: 1 };
      }),
    },
  };
}

describe("trial ended: BillingScheduler.expireTrials", () => {
  // Past the trial and its 3-day margin (TRIAL_GRACE_DAYS).
  const expired = { id: "t1", name: "Salón Lucía", plan: "esencial", subscriptionStatus: "trialing", trialEnd: new Date(Date.now() - 3 * DAY_MS - 60_000) };

  function scheduler(prisma: any) {
    const notices = { notify: jest.fn(async () => undefined) };
    const events = { record: jest.fn() };
    return { s: new BillingScheduler(prisma, events as any, notices as any), notices, events };
  }

  it("puts the account in read-only for 30 days and emails the owner", async () => {
    const prisma = trialPrisma([expired, { ...expired, id: "t2", trialEnd: new Date(Date.now() + DAY_MS) }]);
    const { s, notices } = scheduler(prisma);
    await s.expireTrials();

    const t = prisma.rows.get("t1");
    expect(t.subscriptionStatus).toBe("cancelled");
    expect(Math.abs(t.readOnlyUntil.getTime() - (Date.now() + 30 * DAY_MS))).toBeLessThan(2000);
    expect(notices.notify).toHaveBeenCalledTimes(1);
    expect(notices.notify).toHaveBeenCalledWith("t1", "trial_ended", t.readOnlyUntil);
    expect(prisma.rows.get("t2").subscriptionStatus).toBe("trialing");
  });

  it("not during the margin: a trial that ended a day (or almost 3) ago stays trialing, unemailed", async () => {
    const prisma = trialPrisma([
      { ...expired, id: "t3", trialEnd: new Date(Date.now() - DAY_MS) },
      { ...expired, id: "t4", trialEnd: new Date(Date.now() - 3 * DAY_MS + 60_000) },
    ]);
    const { s, notices, events } = scheduler(prisma);
    await s.expireTrials();
    expect(prisma.rows.get("t3").subscriptionStatus).toBe("trialing");
    expect(prisma.rows.get("t4").subscriptionStatus).toBe("trialing");
    expect(notices.notify).not.toHaveBeenCalled();
    expect(events.record).not.toHaveBeenCalled();
  });

  it("the read-only period counts from the end of the margin, when the job runs", async () => {
    const prisma = trialPrisma([expired]);
    const { s } = scheduler(prisma);
    await s.expireTrials();
    const t = prisma.rows.get("t1");
    expect(t.cancelledAt.getTime()).toBeGreaterThan(expired.trialEnd.getTime() + 3 * DAY_MS);
    expect(Math.abs(t.readOnlyUntil.getTime() - (t.cancelledAt.getTime() + 30 * DAY_MS))).toBeLessThan(1000);
  });

  it("a salon that subscribed in its trial becomes active when the trial ends, without waiting for the margin", async () => {
    const prisma = trialPrisma([
      { ...expired, id: "t5", trialEnd: new Date(Date.now() - 60 * 60_000), stripeSubscriptionId: "sub_1", subscriptionCancelAt: null },
    ]);
    const { s, notices } = scheduler(prisma);
    await s.expireTrials();
    expect(prisma.rows.get("t5").subscriptionStatus).toBe("active");
    expect(notices.notify).not.toHaveBeenCalled();
  });

  it("a second run the same day sends nothing", async () => {
    const prisma = trialPrisma([expired]);
    const { s, notices } = scheduler(prisma);
    await s.expireTrials();
    await s.expireTrials();
    expect(notices.notify).toHaveBeenCalledTimes(1);
  });

  it("a salon that bought a plan between the read and the update is neither locked nor emailed", async () => {
    const prisma = trialPrisma([expired]);
    prisma.tenant.updateMany.mockImplementationOnce(async () => {
      prisma.rows.get("t1").subscriptionStatus = "active";
      return { count: 0 };
    });
    const { s, notices, events } = scheduler(prisma);
    await s.expireTrials();
    expect(prisma.rows.get("t1").subscriptionStatus).toBe("active");
    expect(notices.notify).not.toHaveBeenCalled();
    expect(events.record).not.toHaveBeenCalled();
  });
});

describe("ReadOnlyNoticeService.notify", () => {
  const until = new Date("2026-11-22T10:00:00Z");

  function service(opts: { tenant?: any; owner?: any; send?: jest.Mock } = {}) {
    const prisma = {
      tenant: { findUnique: jest.fn(async () => ("tenant" in opts ? opts.tenant : { name: "Salón Lucía", deletedAt: null })) },
      user: { findFirst: jest.fn(async () => ("owner" in opts ? opts.owner : { email: "duena@salon.test" })) },
    };
    const email = { sendAccountReadOnly: opts.send ?? jest.fn(async () => ({ success: true, id: "e1" })) };
    const config = { get: (k: string) => (k === "APP_BASE_URL" ? "https://app.test/" : undefined) };
    return { svc: new ReadOnlyNoticeService(prisma as any, email as any, config as any), prisma, email };
  }

  it("emails the owner with the salon name, the reason, the date and the Billing link", async () => {
    const { svc, prisma, email } = service();
    await svc.notify("t1", "trial_ended", until);
    expect(prisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: "t1", role: "owner" } }));
    expect(email.sendAccountReadOnly).toHaveBeenCalledWith({
      to: "duena@salon.test",
      tenantName: "Salón Lucía",
      reason: "trial_ended",
      readOnlyUntil: until,
      billingUrl: "https://app.test/dashboard/billing",
    });
  });

  it("sends nothing for a deleted salon or one without an owner", async () => {
    for (const opts of [{ tenant: { name: "X", deletedAt: new Date() } }, { tenant: null }, { owner: null }]) {
      const { svc, email } = service(opts);
      await svc.notify("t1", "cancelled", until);
      expect(email.sendAccountReadOnly).not.toHaveBeenCalled();
    }
  });

  it("never throws: a failed email must not undo the change", async () => {
    const { svc } = service({ send: jest.fn(async () => { throw new Error("Resend down"); }) });
    (svc as any).logger = { error: jest.fn(), warn: jest.fn() };
    await expect(svc.notify("t1", "cancelled", until)).resolves.toBeUndefined();
    expect((svc as any).logger.error).toHaveBeenCalled();
  });
});

describe("cancelled from the dashboard", () => {
  function subs(status: string) {
    const prisma = {
      tenant: {
        findUnique: jest.fn(async () => ({ id: "t1", subscriptionStatus: status, stripeSubscriptionId: null })),
        updateMany: jest.fn(async () => ({ count: status === "cancelled" ? 0 : 1 })),
        update: jest.fn(async () => ({})),
      },
    };
    return { svc: new SubscriptionsService(prisma as any, { get: () => undefined } as any, { client: () => null, current: () => ({ taxEnabled: false }) } as any), prisma };
  }

  it("cancelSubscription says whether this call made the change", async () => {
    const active = subs("active");
    const r = await active.svc.cancelSubscription("t1");
    expect(r.newlyCancelled).toBe(true);
    expect(active.prisma.tenant.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "t1", subscriptionStatus: { not: "cancelled" } } }),
    );
    expect(active.prisma.tenant.update).not.toHaveBeenCalled();

    const again = subs("cancelled");
    const r2 = await again.svc.cancelSubscription("t1");
    expect(r2.newlyCancelled).toBe(false);
    // Cancelling again still restarts the read-only window, as before.
    expect(again.prisma.tenant.update).toHaveBeenCalled();
  });

  function controller(newlyCancelled: boolean) {
    const readOnlyUntil = new Date(Date.now() + 30 * DAY_MS);
    const subscriptionsService = {
      cancelSubscription: jest.fn(async () => ({ subscriptionId: null, status: "cancelled", cancelledAt: new Date(), readOnlyUntil, newlyCancelled })),
    };
    const notices = { notify: jest.fn(async () => undefined) };
    const c = new PaymentsController({} as any, subscriptionsService as any, {} as any, {} as any, {} as any, notices as any, {} as any);
    return { c, notices, readOnlyUntil };
  }

  it("emails the owner a confirmation, once", async () => {
    const { c, notices, readOnlyUntil } = controller(true);
    const res = await c.cancelSubscription({ user: { tenantId: "t1" } });
    expect(notices.notify).toHaveBeenCalledWith("t1", "cancelled", readOnlyUntil);
    expect(res).not.toHaveProperty("newlyCancelled");

    const already = controller(false);
    await already.c.cancelSubscription({ user: { tenantId: "t1" } });
    expect(already.notices.notify).not.toHaveBeenCalled();
  });
});

describe("ReadOnlyNoticeService.notifyPlan", () => {
  const periodEnd = new Date("2027-01-20T10:00:00Z");
  const trialEnd = new Date("2027-01-05T10:00:00Z");
  const cancelAt = new Date("2027-01-20T10:00:00Z");

  function service(terms: any, owner: any = { email: "duena@salon.test" }) {
    const prisma = {
      tenant: { findUnique: jest.fn(async () => ({ name: "Salón Lucía", deletedAt: null })) },
      user: { findFirst: jest.fn(async () => owner) },
    };
    const email = { sendPlanNotice: jest.fn(async (_: any) => ({ success: true })) };
    const config = { get: () => "https://app.test" };
    const subs = { planTerms: jest.fn(async () => terms) };
    return { svc: new ReadOnlyNoticeService(prisma as any, email as any, config as any, subs as any), email };
  }
  const terms = { planName: "Pro", monthlyCents: 4900, periodEnd, trialEnd: null, cancelAt: null };

  it("says the plan, what it costs and the next charge", async () => {
    const { svc, email } = service(terms);
    await svc.notifyPlan("t1", "changed");
    expect(email.sendPlanNotice).toHaveBeenCalledWith({
      to: "duena@salon.test",
      tenantName: "Salón Lucía",
      billingUrl: "https://app.test/dashboard/billing",
      kind: "changed",
      planName: "Pro",
      monthlyCents: 4900,
      inTrial: false,
      date: periodEnd,
    });
  });

  it("contracted in the trial: the first charge is when it ends", async () => {
    const { svc, email } = service({ ...terms, trialEnd });
    await svc.notifyPlan("t1", "contracted");
    expect(email.sendPlanNotice.mock.calls[0][0]).toMatchObject({ inTrial: true, date: trialEnd });
  });

  it("cancelled: the day it ends", async () => {
    const { svc, email } = service({ ...terms, cancelAt });
    await svc.notifyPlan("t1", "cancel_scheduled");
    expect(email.sendPlanNotice.mock.calls[0][0]).toMatchObject({ kind: "cancel_scheduled", date: cancelAt });
  });

  it("nobody to write to, or an email that fails, never breaks the change", async () => {
    const none = service(terms, null);
    await none.svc.notifyPlan("t1", "changed");
    expect(none.email.sendPlanNotice).not.toHaveBeenCalled();
    const broken = service(terms);
    broken.email.sendPlanNotice.mockRejectedValueOnce(new Error("Resend down"));
    (broken.svc as any).logger = { error: jest.fn(), warn: jest.fn() };
    await expect(broken.svc.notifyPlan("t1", "changed")).resolves.toBeUndefined();
  });
});
