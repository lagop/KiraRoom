import { WebhooksController } from "./webhooks.controller";

/**
 * `subscription_started` (the activation funnel's last step) is recorded
 * once per salon: by the invoice.paid that first sets `firstPaidAt`.
 */
describe("invoice.paid records subscription_started once", () => {
  function controller(firstPaidAtSet: boolean) {
    const tenant = { id: "t1", name: "Salón Ana", subscriptionStatus: "trialing" };
    const c = Object.create(WebhooksController.prototype) as any;
    c.logger = { log: () => {}, warn: () => {}, error: () => {} };
    c.prisma = {
      tenant: {
        findFirst: jest.fn().mockResolvedValue(tenant),
        // updateMany only matches while firstPaidAt is still null.
        updateMany: jest.fn().mockResolvedValue({ count: firstPaidAtSet ? 0 : 1 }),
        update: jest.fn(),
      },
    };
    c.events = { record: jest.fn() };
    c.messageBundles = { creditTopUp: jest.fn() };
    c.keepInvoiceCopy = jest.fn();
    return c;
  }
  const invoice = (amount_paid: number) => ({ id: "in_1", customer: "cus_1", amount_paid, currency: "eur", lines: { data: [] } });

  it("on the first paid invoice", async () => {
    const c = controller(false);
    await c.handleInvoicePaid(invoice(4900));
    expect(c.prisma.tenant.updateMany).toHaveBeenCalledWith({
      where: { id: "t1", firstPaidAt: null },
      data: { firstPaidAt: expect.any(Date) },
    });
    expect(c.events.record).toHaveBeenCalledTimes(1);
    expect(c.events.record).toHaveBeenCalledWith("subscription_started", "t1", {
      invoiceId: "in_1",
      amountPaidCents: 4900,
      currency: "eur",
    });
  });

  it("not again once firstPaidAt is set", async () => {
    const c = controller(true);
    await c.handleInvoicePaid(invoice(4900));
    expect(c.events.record).not.toHaveBeenCalled();
  });

  it("not for an invoice with nothing paid (a trial's 0 € invoice)", async () => {
    const c = controller(false);
    await c.handleInvoicePaid(invoice(0));
    expect(c.prisma.tenant.updateMany).not.toHaveBeenCalled();
    expect(c.events.record).not.toHaveBeenCalled();
  });

  it("works without the telemetry service wired", async () => {
    const c = controller(false);
    c.events = undefined;
    await expect(c.handleInvoicePaid(invoice(4900))).resolves.toBeUndefined();
  });
});
