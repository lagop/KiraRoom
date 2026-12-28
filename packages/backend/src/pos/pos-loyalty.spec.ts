import { BadRequestException } from "@nestjs/common";
import { loyaltyByLine } from "./pos-ticket";
import { PosService } from "./pos.service";
import { saleTables, salonTenant } from "./pos-test-kit.testing";

/**
 * The till is where points are spent (a reward comes off the ticket) and
 * where walk-in sales earn them. An appointment's ticket must earn through
 * the appointment only, never a second time as a sale, and a ticket that
 * fails after the points were spent must give them back.
 */
function pos(loyaltyOver: Record<string, any> = {}) {
  const prisma: any = {
    payment: { create: jest.fn(async ({ data }: any) => ({ id: `p${Math.random()}`, ...data })) },
    // Appointments of this salon, not yet paid, 20 EUR each (cents).
    appointment: {
      findMany: jest.fn(async ({ where }: any) =>
        where.id.in.map((id: string) => ({
          id,
          clientId: "c1",
          professionalId: "p1",
          serviceId: "svc1",
          status: "completed",
          paymentStatus: "pending",
          amountPaid: 0,
          totalAmount: 2000,
          service: { price: 20 },
        })),
      ),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    service: { findMany: jest.fn(async () => [{ id: "svc1", name: "Corte", price: 40 }]) },
    client: { findFirst: jest.fn(async ({ where }: any) => (where.id ? { id: where.id } : null)), create: jest.fn() },
    tenant: { findUnique: jest.fn(async () => salonTenant()) },
    professional: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []) },
    ...saleTables(),
  };
  prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
  const loyalty: any = {
    redeemAtSale: jest.fn(async () => ({ discountCents: 1000, pointsSpent: 100, rewardName: "10 EUR", redemptionId: "r1" })),
    cancelSaleRedemption: jest.fn(async () => undefined),
    earnForSale: jest.fn(async () => 30),
    settleAppointment: jest.fn(async () => ({ awarded: 0 })),
    ...loyaltyOver,
  };
  return { service: new PosService(prisma, { deductFunds: jest.fn() } as any, loyalty), prisma, loyalty };
}

const items = [{ serviceId: "svc1", name: "Corte", price: 4000, quantity: 1 }];

describe("POS and loyalty", () => {
  it("takes the reward off the total and earns on what was paid", async () => {
    const { service, prisma, loyalty } = pos();
    const out: any = await service.processCheckout({
      tenantId: "t1",
      clientId: "c1",
      items,
      payments: [{ method: "cash", amount: 3000 }],
      loyaltyRewardId: "rw1",
    } as any);

    expect(out.total).toBe(3000);
    expect(out.loyalty).toMatchObject({ discount: 1000, pointsSpent: 100, pointsEarned: 30 });
    expect(loyalty.earnForSale).toHaveBeenCalledWith("t1", expect.objectContaining({ basisCents: 3000, isVisit: true }));
    const meta = prisma.payment.create.mock.calls[0][0].data.metadata;
    expect(meta).toMatchObject({ posSaleId: out.saleId, loyaltyDiscount: 1000 });
  });

  it("gives the points back when the payment does not cover the discounted total", async () => {
    const { service, loyalty } = pos();
    await expect(
      service.processCheckout({
        tenantId: "t1",
        clientId: "c1",
        items,
        payments: [{ method: "cash", amount: 2000 }],
        loyaltyRewardId: "rw1",
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(loyalty.cancelSaleRedemption).toHaveBeenCalledTimes(1);
  });

  it("an appointment's ticket earns through the appointment, not as a sale", async () => {
    const { service, loyalty, prisma } = pos();
    await service.processCheckout({
      tenantId: "t1",
      clientId: "c1",
      appointmentIds: ["a1", "a2"],
      items,
      payments: [{ method: "card", amount: 4000 }],
    } as any);
    expect(loyalty.earnForSale).not.toHaveBeenCalled();
    expect(loyalty.settleAppointment).toHaveBeenCalledTimes(2);
    expect(prisma.payment.create.mock.calls[0][0].data.metadata.appointmentIds).toEqual(["a1", "a2"]);
  });

  it("refuses appointments of another salon", async () => {
    const { service, prisma } = pos();
    prisma.appointment.findMany = jest.fn(async () => []);
    await expect(
      service.processCheckout({
        tenantId: "t1",
        clientId: "c1",
        appointmentIds: ["a-other"],
        items,
        payments: [{ method: "card", amount: 4000 }],
      } as any),
    ).rejects.toThrow(/no encontrada/);
  });

  it("a loyalty failure never fails the sale", async () => {
    const { service } = pos({ earnForSale: jest.fn(async () => { throw new Error("db down"); }) });
    const out: any = await service.processCheckout({
      tenantId: "t1",
      clientId: "c1",
      items,
      payments: [{ method: "cash", amount: 4000 }],
    } as any);
    expect(out.status).toBe("completed");
    expect(out.loyalty.pointsEarned).toBe(0);
  });
});

describe("the tax the till shows with a reward", () => {
  const previewSaleDiscount = jest.fn(async () => ({ discountCents: 1000, pointsSpent: 100, rewardName: "10 EUR", lineIndex: null }));
  const sale = { tenantId: "t1", clientId: "c1", items, loyaltyRewardId: "rw1" };

  it("is of what is charged, the same in the quote, the sale's answer and its lines", async () => {
    const { service, prisma } = pos({ previewSaleDiscount });
    const quote: any = await service.quote(sale as any);
    const out: any = await service.processCheckout({ ...sale, payments: [{ method: "cash", amount: 3000 }] } as any);
    // 21 % inside 30.00, not inside 40.00.
    expect(quote.total).toBe(3000);
    expect(quote.tax.cents).toBe(521);
    expect(out.tax.cents).toBe(521);
    const lines = (prisma.posSaleLine.createMany.mock.calls as any[]).flatMap(([a]) => a.data);
    expect(lines.reduce((s: number, l: any) => s + l.taxCents, 0)).toBe(521);
  });

  it("a free service comes off its own line", async () => {
    const lines = [
      { netCents: 2000, taxRate: 21, appointmentId: "a1" },
      { netCents: 1000, taxRate: 10, appointmentId: null },
    ];
    expect([...loyaltyByLine(lines, 1000, lines[1]).entries()]).toEqual([[lines[1], 1000]]);
    // Money: the visit first, the rest on what was sold.
    expect([...loyaltyByLine(lines, 2500).entries()]).toEqual([[lines[0], 2000], [lines[1], 500]]);
  });
});
