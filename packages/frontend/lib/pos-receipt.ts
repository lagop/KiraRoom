import type { PosReceipt } from "./api";

/**
 * How the till's ticket is laid out.
 *
 * The sale's invoice carries the services and products sold at the till. A
 * visit charged on the same ticket has its own invoice, and a gift card has
 * none, so their lines go apart, with the invoice's total on its own: the
 * ticket used to print the whole amount under an invoice number that was
 * issued for less.
 *
 * Every line is printed at its price before discounts, with what was taken
 * off it below. The lines less those discounts and the points are the total.
 */
export type ReceiptLine = PosReceipt["lines"][number];

/** A line's price before any discount: its own, the ticket's, the promotion's, the points. */
export function grossCents(line: ReceiptLine): number {
  return line.totalCents + (line.loyaltyDiscountCents ?? 0) + line.discountCents;
}

export function receiptParts(receipt: Pick<PosReceipt, "invoice" | "lines" | "loyaltyDiscountCents">): {
  /** The ticket has lines that are not on its invoice: two blocks. */
  split: boolean;
  invoiced: ReceiptLine[];
  rest: ReceiptLine[];
  /** The points' reward on each block. */
  invoicedLoyaltyCents: number;
  restLoyaltyCents: number;
} {
  const invoiced = receipt.lines.filter((l) => l.onInvoice !== false);
  const rest = receipt.lines.filter((l) => l.onInvoice === false);
  const split = !!receipt.invoice && invoiced.length > 0 && rest.some((l) => l.totalCents > 0);
  if (!split) {
    return {
      split: false,
      invoiced: receipt.lines,
      rest: [],
      invoicedLoyaltyCents: receipt.loyaltyDiscountCents,
      restLoyaltyCents: 0,
    };
  }
  const invoicedLoyaltyCents = invoiced.reduce((s, l) => s + (l.loyaltyDiscountCents ?? 0), 0);
  return {
    split,
    invoiced,
    rest,
    invoicedLoyaltyCents,
    restLoyaltyCents: Math.max(0, receipt.loyaltyDiscountCents - invoicedLoyaltyCents),
  };
}
