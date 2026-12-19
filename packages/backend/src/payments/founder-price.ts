/**
 * "Salón fundador": the first salons pay less for Pro for as long as they
 * stay subscribed (owner's decision, 2026-12-19). The price is stored on the
 * salon (Tenant.founderPriceCents) when the console gives it, so a later
 * change of the offer does not touch who already has it.
 *
 * It is a price of the Pro plan, not a coupon: a 30 euro coupon would also take
 * 30 euros off Esencial or Empresa if the salon changed plan.
 */
export const FOUNDER_PRO_PRICE_CENTS = 4900;
/** How many salons can have it at the same time. */
export const FOUNDER_SEATS = 20;

export interface FounderPriced {
  founderPriceCents?: number | null;
}

/** What this salon pays a month for a plan (per location on Empresa), in cents. */
export function planPriceCents(plan: { id: string; price: number }, tenant: FounderPriced | null | undefined): number {
  const founder = tenant?.founderPriceCents;
  if (plan.id === "pro" && Number.isInteger(founder) && (founder as number) > 0) return Math.min(founder as number, plan.price);
  return plan.price;
}

/** A salon that takes one of the seats: one that left gives its seat back. */
export const FOUNDER_SEAT_WHERE = {
  founderPriceCents: { not: null },
  deletedAt: null,
  isInternal: false,
  subscriptionStatus: { not: "cancelled" as const },
};
