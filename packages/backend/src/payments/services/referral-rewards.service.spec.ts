import { planPriceCents } from "../founder-price";
import { MAX_REWARDS_A_YEAR, ReferralRewardsService, sameBusiness } from "./referral-rewards.service";

type Row = Record<string, any>;
const PAID = new Date("2027-02-01T10:00:00Z");

function salon(id: string, over: Row = {}): Row {
  return {
    id,
    name: `Salón ${id}`,
    plan: "pro",
    taxId: `NIF-${id}`,
    phone: null,
    deletedAt: null,
    blockedAt: null,
    subscriptionStatus: "active",
    founderPriceCents: null,
    firstPaidAt: PAID,
    stripeCustomerId: `cus_${id}`,
    stripeCustomerLivemode: false,
    stripeSubscriptionId: `sub_${id}`,
    referredByTenantId: null,
    referralCode: null,
    users: [{ email: `${id}@salon.es`, firstName: "Ana" }],
    ...over,
  };
}

function setup(tenants: Row[], stripeFails: () => boolean = () => false) {
  const rewards: Row[] = [];
  const credits: Row[] = [];
  const emails: Row[] = [];
  const keys = new Map<string, Row>();
  const prisma: any = {
    tenant: {
      findUnique: async ({ where }: any) => tenants.find((t) => t.id === where.id) ?? null,
      findUniqueOrThrow: async ({ where }: any) => tenants.find((t) => t.id === where.id)!,
      findMany: async () =>
        tenants.filter((t) => t.referredByTenantId && t.firstPaidAt && !rewards.some((r) => r.tenantId === t.id && r.status !== "pending")),
      updateMany: async ({ where, data }: any) => {
        const t = tenants.find((x) => x.id === where.id && x.referralCode === null);
        if (t) Object.assign(t, data);
        return { count: t ? 1 : 0 };
      },
      count: async ({ where }: any) =>
        tenants.filter((t) => t.referredByTenantId === where.referredByTenantId && (!where.firstPaidAt || t.firstPaidAt)).length,
    },
    referralReward: {
      findUnique: async ({ where }: any) => rewards.find((r) => r.tenantId === where.tenantId) ?? null,
      create: async ({ data }: any) => {
        const row = { id: `rw-${rewards.length + 1}`, status: "pending", referredCreditId: null, referrerCreditId: null, reason: null, createdAt: new Date(), ...data };
        rewards.push(row);
        return { ...row };
      },
      update: async ({ where, data }: any) => Object.assign(rewards.find((r) => r.id === where.id)!, data),
      updateMany: async ({ where, data }: any) => {
        const r = rewards.find((x) => x.id === where.id && x.status === where.status);
        if (r) Object.assign(r, data);
        return { count: r ? 1 : 0 };
      },
      count: async ({ where }: any) => rewards.filter((r) => r.referrerTenantId === where.referrerTenantId && r.referrerCreditId).length,
    },
  };
  const stripe = {
    customers: {
      createBalanceTransaction: async (customer: string, body: Row, o: Row) => {
        if (stripeFails()) throw new Error("stripe is down");
        // As Stripe does: the same key answers the same thing.
        if (keys.has(o.idempotencyKey)) return keys.get(o.idempotencyKey);
        const row = { id: `cbtxn_${credits.length + 1}`, customer, ...body };
        credits.push(row);
        keys.set(o.idempotencyKey, row);
        return row;
      },
    },
  };
  const platformStripe: any = { client: () => stripe, current: () => ({ secretKey: ["sk", "test", "x"].join("_") }) };
  const subscriptions: any = {
    plans: { esencial: { id: "esencial", price: 4900 }, pro: { id: "pro", price: 7900 }, empresa: { id: "empresa", price: 14900 } },
    normalizePlan: (p: string) => p,
  };
  const service = new ReferralRewardsService(
    prisma,
    platformStripe,
    subscriptions,
    { sendReferralReward: async (d: Row) => (emails.push(d), { success: true }) } as any,
    { get: () => undefined } as any,
  );
  return { service, rewards, credits, emails, tenants };
}

describe("Recomienda un salón", () => {
  it("gives each side a month of its own plan when the new salon pays", async () => {
    const s = setup([salon("a", { founderPriceCents: 3900 }), salon("b", { plan: "esencial", referredByTenantId: "a" })]);
    expect(await s.service.settle("b")).toBe(true);
    expect(s.credits.map((c) => [c.customer, c.amount, c.currency])).toEqual([
      ["cus_b", -4900, "eur"],
      ["cus_a", -3900, "eur"],
    ]);
    expect(s.emails.map((e) => [e.to, e.kind, e.otherSalon])).toEqual([
      ["b@salon.es", "referred", "Salón a"],
      ["a@salon.es", "referrer", "Salón b"],
    ]);
  });

  it("never credits twice: not with the webhook repeated, nor with the sweep behind it", async () => {
    const s = setup([salon("a"), salon("b", { referredByTenantId: "a" })]);
    await s.service.settle("b");
    expect(await s.service.settle("b")).toBe(false);
    expect(await s.service.sweep()).toBe(0);
    expect(s.credits).toHaveLength(2);
    expect(s.emails).toHaveLength(2);
  });

  it("finishes later what Stripe did not answer, without repeating the half already done", async () => {
    let calls = 0;
    const s = setup([salon("a"), salon("b", { referredByTenantId: "a" })], () => ++calls === 2);
    await expect(s.service.settle("b")).rejects.toThrow("stripe is down");
    expect(s.rewards[0]).toMatchObject({ status: "pending", referredCents: 7900, referrerCreditId: null });
    expect(await s.service.sweep()).toBe(1);
    expect(s.credits.map((c) => c.customer)).toEqual(["cus_b", "cus_a"]);
    expect(s.rewards[0].status).toBe("done");
  });

  it("waits for the payment, and ignores a salon nobody recommended", async () => {
    const s = setup([salon("a"), salon("b", { referredByTenantId: "a", firstPaidAt: null }), salon("c")]);
    expect(await s.service.settle("b")).toBe(false);
    expect(await s.service.settle("c")).toBe(false);
    expect(s.rewards).toHaveLength(0);
  });

  it("gives nothing when both are the same business", async () => {
    const s = setup([salon("a", { taxId: "B-12.345.678" }), salon("b", { taxId: "b12345678", referredByTenantId: "a" })]);
    expect(await s.service.settle("b")).toBe(false);
    expect(s.rewards[0]).toMatchObject({ status: "rejected", reason: "same_tax_id" });
    expect(s.credits).toHaveLength(0);
    expect(await s.service.sweep()).toBe(0);
  });

  it.each([
    ["has left", { subscriptionStatus: "cancelled" }, "referrer_without_plan"],
    ["never took a plan", { stripeSubscriptionId: null, subscriptionStatus: "trialing" }, "referrer_without_plan"],
    ["was deleted", { deletedAt: PAID }, "referrer_gone"],
  ])("the new salon keeps its month when the other %s", async (_what, over, reason) => {
    const s = setup([salon("a", over), salon("b", { referredByTenantId: "a" })]);
    expect(await s.service.settle("b")).toBe(true);
    expect(s.credits.map((c) => c.customer)).toEqual(["cus_b"]);
    expect(s.rewards[0]).toMatchObject({ status: "done", reason });
    expect(s.emails.map((e) => e.kind)).toEqual(["referred"]);
  });

  it(`a salon earns ${MAX_REWARDS_A_YEAR} months a year at most`, async () => {
    const many = Array.from({ length: MAX_REWARDS_A_YEAR + 1 }, (_, i) => salon(`n${i}`, { referredByTenantId: "a" }));
    const s = setup([salon("a"), ...many]);
    for (const t of many) await s.service.settle(t.id);
    expect(s.credits.filter((c) => c.customer === "cus_a")).toHaveLength(MAX_REWARDS_A_YEAR);
    expect(s.rewards.at(-1)).toMatchObject({ status: "done", reason: "year_limit" });
  });

  it("the owner's page: one code for good, and only counts", async () => {
    const s = setup([salon("a"), salon("b", { referredByTenantId: "a" }), salon("c", { referredByTenantId: "a", firstPaidAt: null })]);
    await s.service.settle("b");
    const first = await s.service.mine("a");
    expect(first).toMatchObject({ signedUp: 2, paying: 1, monthsEarned: 1, monthCents: 7900, earnsNow: true });
    expect(first.url).toBe(`https://kiraroom.com/?ref=${first.code}`);
    expect((await s.service.mine("a")).code).toBe(first.code);
    expect(JSON.stringify(first)).not.toContain("Salón b");
  });

  it("the recommended salon sees its month: to come, then credited", async () => {
    const b = salon("b", { referredByTenantId: "a", firstPaidAt: null });
    const s = setup([salon("a"), b]);
    expect(await s.service.received("b")).toEqual({ from: "Salón a", status: "pending", cents: null });
    b.firstPaidAt = PAID;
    await s.service.settle("b");
    expect(await s.service.received("b")).toEqual({ from: "Salón a", status: "credited", cents: 7900 });
    expect(await s.service.received("a")).toBeNull();
  });

  it("no month is promised to the same business, before or after paying", async () => {
    const s = setup([salon("a"), salon("b", { referredByTenantId: "a", taxId: "NIF-a" })]);
    expect(await s.service.received("b")).toBeNull();
    await s.service.settle("b");
    expect(await s.service.received("b")).toBeNull();
  });

  it("recognises the same owner behind an address with a plus, or the same phone", () => {
    const side = (email: string, phone: string | null = null) => ({ taxId: null, phone, users: [{ email, firstName: null }] });
    expect(sameBusiness(side("ana@salon.es"), side("Ana+2@salon.es"))).toBe("same_email");
    expect(sameBusiness(side("a@x.es", "+34 600 11 22 33"), side("b@x.es", "600112233"))).toBe("same_phone");
    expect(sameBusiness(side("a@x.es"), side("b@x.es"))).toBeNull();
  });
});

describe("the founder price", () => {
  const pro = { id: "pro", price: 7900 };
  it("is of Pro only, and never more than the list price", () => {
    expect(planPriceCents(pro, { founderPriceCents: 4900 })).toBe(4900);
    expect(planPriceCents(pro, { founderPriceCents: 9900 })).toBe(7900);
    expect(planPriceCents({ id: "esencial", price: 4900 }, { founderPriceCents: 3900 })).toBe(4900);
    expect(planPriceCents({ id: "empresa", price: 14900 }, { founderPriceCents: 4900 })).toBe(14900);
    expect(planPriceCents(pro, { founderPriceCents: 0 })).toBe(7900);
    expect(planPriceCents(pro, null)).toBe(7900);
  });
});
