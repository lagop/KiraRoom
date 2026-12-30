import { chargedInPeriod } from "./charged-vs-invoiced";
import { TaxReportsService } from "./tax-reports.service";

/**
 * Beside the 303 / 420 draft: what the quarter charged against what it
 * invoiced. The draft only adds up invoices, and the visits charged without
 * one were a line of text with no figure.
 */

function db(taken: number | null, back: number | null) {
  const payment = { aggregate: jest.fn(async (_args: any) => ({ _sum: { amount: taken } })) };
  const refund = { aggregate: jest.fn(async (_args: any) => ({ _sum: { amount: back } })) };
  return { payment, refund };
}
const Q4 = { start: "2026-10-01", end: "2026-12-31" };

describe("chargedInPeriod", () => {
  it("adds the salon's days, less what was given back in them", async () => {
    const mock = db(50_000, 3_000);
    await expect(chargedInPeriod(mock as any, "t1", Q4, "Europe/Madrid")).resolves.toBe(47_000);
    // Madrid's midnights: UTC+2 on 1 October, UTC+1 on 1 January.
    const quarter = { gte: new Date("2026-09-30T22:00:00.000Z"), lt: new Date("2026-12-31T23:00:00.000Z") };
    expect(mock.payment.aggregate.mock.calls[0][0].where.createdAt).toEqual(quarter);
    expect(mock.refund.aggregate.mock.calls[0][0].where.createdAt).toEqual(quarter);
  });

  it("leaves out gift cards sold, points and the test booking, on both sides", async () => {
    const mock = db(null, null);
    await expect(chargedInPeriod(mock as any, "t1", Q4, "Europe/Madrid")).resolves.toBe(0);
    const rule = {
      tenantId: "t1",
      type: { not: "gift_card" },
      method: { not: "loyalty_points" },
      NOT: { appointment: { is: { isTest: true } } },
    };
    expect(mock.payment.aggregate.mock.calls[0][0].where).toMatchObject(rule);
    expect(mock.refund.aggregate.mock.calls[0][0].where).toMatchObject({ status: "succeeded", payment: rule });
  });

  it("a payment later refunded still counts the day it was charged, if its refund is recorded", async () => {
    const mock = db(0, 0);
    await chargedInPeriod(mock as any, "t1", Q4, "Europe/Madrid");
    expect(mock.payment.aggregate.mock.calls[0][0].where.OR).toEqual([
      { status: "paid" },
      { status: "refunded", refunds: { some: { status: "succeeded" } } },
    ]);
  });
});

describe("TaxReportsService.generate, beside the draft", () => {
  it("says what was charged, invoiced and the difference, and does not save it", async () => {
    const upsert = jest.fn(async (args: any) => ({ ...args.create, id: "r1" }));
    const invoice = (totalCents: number) => ({
      totalCents,
      series: totalCents < 0 ? "R" : "A",
      status: "issued",
      issueDate: new Date("2026-11-10"),
      taxBreakdown: [],
    });
    const prisma: any = {
      ...db(100_000, 10_000),
      tenant: { findUnique: async () => ({ fiscalSettings: { taxRegime: "iva" }, timezone: "Europe/Madrid" }) },
      invoice: { findMany: async () => [invoice(30_000), invoice(-5_000)] },
      taxReport: { upsert },
    };
    const report = await new TaxReportsService(prisma).generate("t1", "modelo_303", 2026, 4);
    expect(report.charged).toEqual({
      chargedCents: 90_000,
      invoicedCents: 25_000,
      differenceCents: 65_000,
      autoInvoiceAppointments: false,
      externalInvoicing: false,
    });
    expect(JSON.stringify(upsert.mock.calls[0][0])).not.toContain("chargedCents");
  });
});
