import { PrismaClient } from "@prisma/client";
import { TrialCallsService } from "./trial-calls";

/** «Para llamar» against a real database: who is in it and which phone. */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb("trials that ended unpaid (real database)", () => {
  const db = new PrismaClient();
  const run = `calls-${process.pid}-${Date.now()}`;
  const NOW = new Date("2031-05-20T10:00:00.000Z");
  const ended = new Date("2031-05-10T09:00:00.000Z");
  const ids: string[] = [];

  async function salon(name: string, data: Record<string, unknown> = {}, owner: Record<string, unknown> = {}) {
    const t = await db.tenant.create({
      data: { name: `${name} ${run}`, slug: `${name}-${run}`, plan: "pro", subscriptionStatus: "cancelled", trialEnd: ended, currentPeriodStart: ended, currentPeriodEnd: ended, ...data } as any,
    });
    ids.push(t.id);
    await db.user.create({
      data: { tenantId: t.id, role: "owner", email: `${name}-${run}@example.test`, passwordHash: "x", firstName: "Ana", lastName: "Gil", isActive: true, ...owner } as any,
    });
    return t.id;
  }

  afterAll(async () => {
    await db.user.deleteMany({ where: { tenantId: { in: ids } } });
    await db.tenant.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });

  it("lists who left, newest first, and leaves out who pays, was invited or asked to go", async () => {
    const plain = await salon("plain", { phone: "600 111 222" });
    const ownPhone = await salon("own", { trialEnd: new Date("2031-05-12T09:00:00.000Z") }, { phone: "600 333 444", productTipsOptOutAt: NOW });
    const grace = await salon("grace", { subscriptionStatus: "trialing", trialEnd: new Date("2031-05-18T09:00:00.000Z") });
    // Cancelled by hand on its fourth day: it left that day, not at the trial's end.
    const early = await salon("early", { cancelledAt: new Date("2031-05-05T09:00:00.000Z"), trialEnd: new Date("2031-05-15T09:00:00.000Z") });
    await salon("running", { subscriptionStatus: "trialing", trialEnd: new Date("2031-05-25T09:00:00.000Z") });
    await salon("paid", { firstPaidAt: ended });
    await salon("subscribed", { subscriptionStatus: "trialing", stripeSubscriptionId: `sub_${run}` });
    await salon("courtesy", { courtesyPlan: "pro", courtesyUntil: new Date("2031-08-01") });
    await salon("leaving", { deletionRequestedAt: ended });
    await salon("blocked", { blockedAt: ended });
    await salon("internal", { isInternal: true });
    await salon("deleted", { deletedAt: ended });

    const service = new TrialCallsService(db as any);
    const mine = async (q: { from?: string; to?: string } = {}) => {
      const out = await service.list(q, NOW);
      return { ...out, salons: out.salons.filter((s) => ids.includes(s.id)) };
    };
    const out = await mine();
    expect([out.from, out.to]).toEqual(["2031-04-20", "2031-05-20"]);
    expect(out.salons.map((s) => s.id)).toEqual([grace, ownPhone, plain, early]);
    const by = (id: string) => out.salons.find((s) => s.id === id)!;
    expect(by(plain)).toMatchObject({ phone: "600 111 222", inGrace: false, noTips: false, appointments: 0, owner: { name: "Ana Gil" } });
    expect(by(ownPhone)).toMatchObject({ phone: "600 333 444", noTips: true });
    expect(by(grace)).toMatchObject({ phone: null, inGrace: true });
    expect(by(early).endedAt.toISOString()).toBe("2031-05-05T09:00:00.000Z");

    // Both days included, Spain's.
    expect((await mine({ from: "2031-05-10", to: "2031-05-10" })).salons.map((s) => s.id)).toEqual([plain]);
    expect((await mine({ from: "2031-05-11", to: "2031-05-11" })).salons).toEqual([]);
    await expect(service.list({ from: "2031-05-12", to: "2031-05-11" }, NOW)).rejects.toMatchObject({ status: 400 });
  });
});
