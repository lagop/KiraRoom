import { PrismaClient } from "@prisma/client";
import { randomUUID } from "crypto";
import { SUMS_CHECKS } from "./sums-check";

/**
 * L2: the nightly check of sums against a real database. A salon whose
 * figures agree gives no finding; then each figure is broken on its own and
 * its check, and only the ones that look at it, must say so.
 *
 * Skipped when no database is reachable, so `npm test` stays green on a
 * workstation without Postgres. CI provides one.
 */
const prisma = new PrismaClient();
const db: any = prisma;
let reachable = false;

const run = randomUUID().slice(0, 8);
const since = new Date(Date.now() - 60_000);
const year = new Date().getUTCFullYear();
const NEXT_WEEK = new Date(Math.ceil(Date.now() / 864e5) * 864e5 + 7 * 864e5 + 10 * 3600e3); // 10:00
const id: Record<string, string> = {};

/** The checks that find something in these salons. */
async function findings(): Promise<string[]> {
  const out: string[] = [];
  for (const check of SUMS_CHECKS) {
    const rows = await prisma.$queryRaw<Array<{ tenantId: string }>>(check.sql(since));
    if (rows.some((r) => r.tenantId === id.tenant || r.tenantId === id.other)) out.push(check.key);
  }
  return out;
}

const salon = (name: string) =>
  db.tenant.create({
    data: {
      name,
      slug: `l2-sums-${name}-${run}`,
      plan: "pro",
      subscriptionStatus: "active",
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 864e5),
    },
  });

const visit = (startTime: Date, over: Record<string, unknown> = {}) =>
  db.appointment.create({
    data: {
      tenantId: id.tenant,
      clientId: id.client,
      professionalId: id.professional,
      serviceId: id.service,
      scheduledDate: new Date(startTime.toISOString().slice(0, 10)),
      scheduledTime: startTime.toISOString().slice(11, 16),
      startTime,
      duration: 60,
      endTime: new Date(startTime.getTime() + 3600e3).toISOString().slice(11, 16),
      price: 30,
      totalAmount: 3000,
      status: "confirmed",
      ...over,
    },
  });

beforeAll(async () => {
  try {
    await prisma.$connect();
    reachable = true;
  } catch (e) {
    console.error("[l2] database unreachable, skipping:", (e as Error).message.slice(0, 160));
    return;
  }
  const own = await salon("own");
  id.tenant = own.id;
  id.other = (await salon("other")).id;
  const tenantId = own.id;
  id.client = (await db.client.create({ data: { tenantId, firstName: "Ana", lastName: "L2" } })).id;
  id.professional = (
    await db.professional.create({ data: { tenantId, firstName: "Pau", lastName: "L2", email: `p-${run}@example.test`, hireDate: new Date() } })
  ).id;
  id.service = (await db.service.create({ data: { tenantId, name: "Corte", category: "hair", duration: 60, price: 30 } })).id;
  id.appointment = (await visit(NEXT_WEEK, { amountPaid: 2000, paymentStatus: "paid" })).id;
  id.after = (await visit(new Date(NEXT_WEEK.getTime() + 3600e3))).id;

  id.session = (
    await db.cashSession.create({
      data: {
        tenantId,
        status: "closed",
        openedById: "u",
        closedById: "u",
        openingFloatCents: 5000,
        closedAt: new Date(),
        // 50 of float + 30 paid - 10 given back + 20 loaded in a wallet - 5 handed back - 15 taken out.
        expectedCashCents: 7000,
        countedCashCents: 6900,
        discrepancyCents: -100,
        movements: { create: { tenantId, type: "out", amountCents: 1500, reason: "l2", createdById: "u" } },
      },
    })
  ).id;
  id.sale = (
    await db.posSale.create({
      data: {
        tenantId,
        requestId: randomUUID(),
        clientId: id.client,
        subtotalCents: 3000,
        totalCents: 3000,
        cashSessionId: id.session,
        lines: { create: { tenantId, lineIndex: 0, kind: "appointment", description: "Corte", unitPriceCents: 3000, totalCents: 3000 } },
      },
    })
  ).id;
  id.payment = (
    await db.payment.create({
      data: {
        tenantId,
        type: "appointment",
        status: "paid",
        method: "cash",
        amount: 3000,
        appointmentId: id.appointment,
        clientId: id.client,
        cashSessionId: id.session,
        metadata: { posSaleId: id.sale },
        refunds: { create: { amount: 1000, status: "succeeded", cashSessionId: id.session } },
      },
    })
  ).id;
  const wallet = await db.clientWallet.create({ data: { tenantId, clientId: id.client, balance: 1500 } });
  id.wallet = wallet.id;
  await db.walletTransaction.create({
    data: { walletId: wallet.id, type: "credit", amount: 2000, balanceAfter: 2000, method: "cash", cashSessionId: id.session, createdAt: new Date(Date.now() - 5000) },
  });
  await db.walletTransaction.create({
    data: { walletId: wallet.id, type: "debit", amount: 500, balanceAfter: 1500, method: "cash", cashSessionId: id.session },
  });
  id.gift = (
    await db.giftCard.create({
      data: {
        tenantId,
        code: `L2${run}`,
        initialAmount: 5000,
        currentBalance: 5000,
        transactions: { create: { type: "created", amount: 5000, balanceAfter: 5000 } },
      },
    })
  ).id;
  id.invoice = (
    await db.invoice.create({
      data: {
        tenantId,
        series: "A",
        number: `${year}-000001`,
        issueDate: new Date(),
        recipientType: "client",
        recipientId: id.client,
        recipientName: "Ana",
        subtotalCents: 2479,
        taxBreakdown: [{ rate: 21, baseCents: 2479, taxCents: 521 }],
        totalCents: 3000,
        sourceType: "appointment",
        sourceId: id.appointment,
        lines: { create: { description: "Corte", quantity: 1, unitPriceCents: 3000, taxCents: 521, totalCents: 3000 } },
      },
    })
  ).id;
  id.sequence = (await db.fiscalSequence.create({ data: { tenantId, series: "A", year, lastNumber: 1 } })).id;
  id.payout = (
    await db.commissionPayout.create({
      data: {
        tenantId,
        professionalId: id.professional,
        amountCents: 1200,
        itemCount: 2,
        // A visit of their own and a part of another's.
        items: { appointments: [{ id: id.after, rate: 40, amount: 1000 }], parts: [{ id: id.after, rate: 10, amount: 200 }], lines: [], adjustments: [] },
      },
    })
  ).id;
}, 60_000);

afterAll(async () => {
  if (reachable) {
    const tenantId = { in: [id.tenant, id.other].filter(Boolean) };
    await db.refund.deleteMany({ where: { payment: { tenantId } } });
    await db.payment.deleteMany({ where: { tenantId } });
    await db.invoice.deleteMany({ where: { tenantId } });
    await db.commissionPayout.deleteMany({ where: { tenantId } });
    await db.appointment.deleteMany({ where: { tenantId } });
    await db.tenant.deleteMany({ where: { id: tenantId } });
  }
  await prisma.$disconnect();
}, 60_000);

it("finds nothing in a salon whose figures agree", async () => {
  if (!reachable) return;
  expect(await findings()).toEqual([]);
}, 60_000);

/** [what breaks, how, how it is put back, the checks that must see it] */
const BREAKS: Array<[string, () => Promise<unknown>, () => Promise<unknown>, string[]]> = [
  ["a sale's total", () => sale({ totalCents: 3100 }), () => sale({ totalCents: 3000 }), ["sale_lines", "sale_payments"]],
  ["an appointment's «Pagado»", () => appointment({ amountPaid: 3000 }), () => appointment({ amountPaid: 2000 }), ["appointment_paid"]],
  [
    "a refund bigger than the payment",
    () => db.refund.updateMany({ where: { paymentId: id.payment }, data: { amount: 3500 } }),
    () => db.refund.updateMany({ where: { paymentId: id.payment }, data: { amount: 1000 } }),
    ["appointment_paid", "refund_over_payment", "cash_session"],
  ],
  [
    "the same charge again",
    async () => {
      await db.payment.create({
        data: { tenantId: id.tenant, type: "appointment", status: "paid", method: "cash", amount: 3000, appointmentId: id.appointment, clientId: id.client },
      });
      await appointment({ amountPaid: 5000 });
    },
    async () => {
      await db.payment.deleteMany({ where: { tenantId: id.tenant, id: { not: id.payment } } });
      await appointment({ amountPaid: 2000 });
    },
    ["charged_twice"],
  ],
  ["an invoice's base", () => invoice({ subtotalCents: 2480 }), () => invoice({ subtotalCents: 2479 }), ["invoice_tax"]],
  [
    "an invoice's lines",
    () => db.invoiceLine.updateMany({ where: { invoiceId: id.invoice }, data: { totalCents: 2900 } }),
    () => db.invoiceLine.updateMany({ where: { invoiceId: id.invoice }, data: { totalCents: 3000 } }),
    ["invoice_lines"],
  ],
  [
    "a number missing in the series",
    () => db.fiscalSequence.update({ where: { id: id.sequence }, data: { lastNumber: 2 } }),
    () => db.fiscalSequence.update({ where: { id: id.sequence }, data: { lastNumber: 1 } }),
    ["invoice_numbers"],
  ],
  [
    "the cash the till expected",
    () => db.cashSession.update({ where: { id: id.session }, data: { expectedCashCents: 7100, discrepancyCents: -200 } }),
    () => db.cashSession.update({ where: { id: id.session }, data: { expectedCashCents: 7000, discrepancyCents: -100 } }),
    ["cash_session"],
  ],
  [
    "a wallet's balance",
    () => db.clientWallet.update({ where: { id: id.wallet }, data: { balance: 2000 } }),
    () => db.clientWallet.update({ where: { id: id.wallet }, data: { balance: 1500 } }),
    ["wallet_balance"],
  ],
  [
    "a gift card's balance",
    () => db.giftCard.update({ where: { id: id.gift }, data: { currentBalance: 4000 } }),
    () => db.giftCard.update({ where: { id: id.gift }, data: { currentBalance: 5000 } }),
    ["gift_card_balance"],
  ],
  [
    "what a commission payout paid",
    () => db.commissionPayout.update({ where: { id: id.payout }, data: { amountCents: 1500 } }),
    () => db.commissionPayout.update({ where: { id: id.payout }, data: { amountCents: 1200 } }),
    ["commission_payout"],
  ],
  [
    "a client who is another salon's",
    () => db.client.update({ where: { id: id.client }, data: { tenantId: id.other } }),
    () => db.client.update({ where: { id: id.client }, data: { tenantId: id.tenant } }),
    ["other_salon"],
  ],
  [
    "two appointments at once",
    () => db.appointment.update({ where: { id: id.after }, data: { startTime: new Date(NEXT_WEEK.getTime() + 1800e3) } }),
    () => db.appointment.update({ where: { id: id.after }, data: { startTime: new Date(NEXT_WEEK.getTime() + 3600e3) } }),
    ["double_booked"],
  ],
];
const sale = (data: object) => db.posSale.update({ where: { id: id.sale }, data });
const appointment = (data: object) => db.appointment.update({ where: { id: id.appointment }, data });
const invoice = (data: object) => db.invoice.update({ where: { id: id.invoice }, data });

it.each(BREAKS)("sees %s", async (_what, breakIt, mend, expected) => {
  if (!reachable) return;
  await breakIt();
  try {
    expect((await findings()).sort()).toEqual([...expected].sort());
  } finally {
    await mend();
  }
}, 60_000);

it("does not compare a payout with a visit partly given back: the payout keeps its whole commission", async () => {
  if (!reachable) return;
  const items = { appointments: [{ id: id.appointment, rate: 40, amount: 1000 }], lines: [], adjustments: [] };
  const extra = await db.commissionPayout.create({
    data: { tenantId: id.tenant, professionalId: id.professional, amountCents: 667, itemCount: 1, items },
  });
  expect(await findings()).toEqual([]);
  await db.commissionPayout.delete({ where: { id: extra.id } });
}, 60_000);

it("has every check broken by a case above", () => {
  const covered = new Set(BREAKS.flatMap((b) => b[3]));
  expect(SUMS_CHECKS.map((c) => c.key).filter((k) => !covered.has(k))).toEqual([]);
});
