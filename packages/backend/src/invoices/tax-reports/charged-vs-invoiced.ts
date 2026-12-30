import { PaymentMethod, PaymentStatus, PaymentType, Prisma, RefundStatus } from "@prisma/client";
import { instantRange } from "../../analytics/analytics-metrics";

/**
 * What the salon charged in a quarter against what it invoiced, tax included.
 *
 * The quarterly drafts (303, 420) only add up invoices, and a visit charged
 * without one is not in them: a salon that charged 44.000 EUR in a quarter
 * got a draft of 3.858 EUR, and a line saying "the sales you have not
 * invoiced" with no figure.
 */
export interface ChargedVsInvoiced {
  /** Charged in the quarter less given back in it, cents, tax included. */
  chargedCents: number;
  /** The quarter's invoices, rectificativas subtracted, cents, tax included. */
  invoicedCents: number;
  /** chargedCents - invoicedCents: over 0, charged with no invoice. */
  differenceCents: number;
  /** Whether completing a visit issues its invoice by itself (Ajustes fiscales). */
  autoInvoiceAppointments: boolean;
  /** The salon invoices with another program: the draft misses those invoices, so it is not one to file. */
  externalInvoicing: boolean;
}

/**
 * The payments that count: a sale's money, by the day it was charged.
 * Selling a gift card does not (its invoice is that of what it pays for, so
 * paying WITH one does), nor what was paid with points (off the invoice too),
 * nor the wizard's test booking.
 */
export function chargedPaymentsWhere(tenantId: string): Prisma.PaymentWhereInput {
  return {
    tenantId,
    type: { not: PaymentType.gift_card },
    method: { not: PaymentMethod.loyalty_points },
    NOT: { appointment: { is: { isTest: true } } },
  };
}

type Db = Pick<Prisma.TransactionClient, "payment" | "refund">;

/**
 * Charged from `start` to `end` (the salon's days, both included). A refund
 * comes off the day it is made, as its rectificativa does in the return, not
 * the day of the sale.
 */
export async function chargedInPeriod(
  db: Db,
  tenantId: string,
  period: { start: string; end: string },
  timeZone: string,
): Promise<number> {
  const createdAt = instantRange(period, timeZone);
  const where = chargedPaymentsWhere(tenantId);
  const [taken, back] = await Promise.all([
    db.payment.aggregate({
      where: {
        ...where,
        createdAt,
        // A refunded payment with no refund rows is from before they were
        // recorded: nobody knows which day the money went back, so it adds nothing.
        OR: [
          { status: PaymentStatus.paid },
          { status: PaymentStatus.refunded, refunds: { some: { status: RefundStatus.succeeded } } },
        ],
      },
      _sum: { amount: true },
    }),
    db.refund.aggregate({
      where: { status: RefundStatus.succeeded, createdAt, payment: where },
      _sum: { amount: true },
    }),
  ]);
  return (taken._sum.amount ?? 0) - (back._sum.amount ?? 0);
}
