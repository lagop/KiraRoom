import { ConflictException, NotFoundException } from "@nestjs/common";
import { activationSteps, ActivationTenant, channelTable } from "./activation-funnel";
import { monthlyPlanRevenue } from "./saas.service";
import { TENANT_FOUNDER_AUDIT_ACTION, TenantFounderController } from "./tenant-founder.controller";

function setup(seed: Record<string, any> | null, taken = 0) {
  const row = seed && { id: "t1", slug: "salon", founderPriceCents: null, stripeSubscriptionId: null, subscriptionStatus: "trialing", ...seed };
  const records: any[] = [];
  const tenant = {
    findFirst: jest.fn(async () => row && { ...row }),
    count: jest.fn(async () => taken),
    update: jest.fn(async ({ data }: any) => Object.assign(row!, data)),
  };
  const prisma: any = { tenant, $transaction: async (fn: any) => fn({ tenant, $queryRaw: async () => [] }) };
  const auditLog: any = { record: async (action: string, params: any) => records.push({ action, ...params }) };
  const controller = new TenantFounderController(prisma, auditLog);
  const set = (founder: boolean) => controller.setFounder({ user: { id: "o1", role: "saas_owner" } }, "t1", { founder });
  return { controller, set, tenant, records, row };
}

describe("Salón fundador in the console", () => {
  it("gives the price, takes it back, and records both", async () => {
    const s = setup({});
    await expect(s.set(true)).resolves.toMatchObject({ founderPriceCents: 4900 });
    await expect(s.set(false)).resolves.toMatchObject({ founderPriceCents: null });
    expect(s.records.map((r) => [r.action, r.metadata.from, r.metadata.to])).toEqual([
      [TENANT_FOUNDER_AUDIT_ACTION, null, 4900],
      [TENANT_FOUNDER_AUDIT_ACTION, 4900, null],
    ]);
  });

  it("a founder keeps the price it was given, whatever the offer is now", async () => {
    const s = setup({ founderPriceCents: 3900 });
    await expect(s.set(true)).resolves.toEqual({ id: "t1", founderPriceCents: 3900 });
    expect(s.tenant.update).not.toHaveBeenCalled();
  });

  it("not with a subscription running, nor with the seats gone", async () => {
    await expect(setup({ stripeSubscriptionId: "sub_1", subscriptionStatus: "active" }).set(true)).rejects.toThrow(ConflictException);
    await expect(setup({}, 20).set(true)).rejects.toThrow("20 plazas");
    await expect(setup({ stripeSubscriptionId: "sub_1", subscriptionStatus: "cancelled" }, 19).set(true)).resolves.toMatchObject({ founderPriceCents: 4900 });
    await expect(setup(null).set(true)).rejects.toThrow(NotFoundException);
  });

  it("counts for what it pays in the platform's revenue", () => {
    expect(monthlyPlanRevenue("pro", 1, [], 4900)).toBe(49);
    expect(monthlyPlanRevenue("pro", 1, [1290], 4900)).toBe(61.9);
    expect(monthlyPlanRevenue("pro", 1)).toBe(79);
    expect(monthlyPlanRevenue("esencial", 1, [], 4900)).toBe(49);
    expect(monthlyPlanRevenue("empresa", 2, [], 4900)).toBe(298);
  });
});

describe("Activación by channel", () => {
  const salon = (id: string, over: Partial<ActivationTenant>, paid = false): ActivationTenant => ({
    id,
    name: id,
    createdAt: new Date(),
    subscriptionStatus: "trialing",
    lastLoginAt: null,
    steps: activationSteps({
      wizardFinishedAt: null, linkSharedEventAt: null, firstWidgetAt: null, firstLinkBookingAt: null,
      firstAppointmentAt: null, firstOnlineBookingAt: null, firstPaidAt: paid ? new Date() : null,
    }),
    ...over,
  });

  it("groups the salons by where they came from and says how many pay", () => {
    const rows = channelTable([
      salon("a", { signupSource: "visita" }, true),
      salon("b", { signupSource: "visita", heardFrom: "google" }),
      salon("c", { heardFrom: "instagram" }),
      salon("d", {}),
    ]);
    expect(rows.map((r) => [r.channel, r.signups, r.steps.paid.count, r.steps.paid.percent])).toEqual([
      ["visita", 2, 1, 50],
      ["directo", 1, 0, 0],
      ["instagram", 1, 0, 0],
    ]);
  });
});
