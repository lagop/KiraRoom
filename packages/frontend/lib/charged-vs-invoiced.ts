/**
 * What the salon charged in a quarter against what it invoiced
 * (`charged` of POST /tax-reports/:type/:year/:quarter/generate), for the
 * notice beside the 303 and 420 drafts, which only add up invoices.
 */
export interface ChargedVsInvoiced {
  /** Cents, tax included; refunds of the quarter subtracted. */
  chargedCents: number;
  /** Cents, tax included; rectificativas subtracted. */
  invoicedCents: number;
  /** Charged less invoiced. */
  differenceCents: number;
  /** Whether completing a visit issues its invoice by itself. */
  autoInvoiceAppointments: boolean;
}

/** Under this it is the rounding of many invoices, not a missing one. */
const ROUNDING_CENTS = 100;

/**
 * - missing: charged with no invoice, so not in the draft;
 * - over: invoiced more than was charged;
 * - match: the same, but for the rounding;
 * - none: nothing to say (no charges nor invoices, or an older server).
 */
export function chargedState(c: ChargedVsInvoiced | null | undefined): "missing" | "over" | "match" | "none" {
  if (!c || (!c.chargedCents && !c.invoicedCents)) return "none";
  if (Math.abs(c.differenceCents) < ROUNDING_CENTS) return "match";
  return c.differenceCents > 0 ? "missing" : "over";
}
