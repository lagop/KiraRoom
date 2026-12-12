import { countryPackOf, DEFAULT_COUNTRY_PACK } from "@kira/shared";

/**
 * The currency of a charge, decided in one place.
 *
 * `'eur'` was typed into every call to Stripe. There are two different
 * questions behind it, and they stop having the same answer with a second
 * country:
 *
 *  - what KiraRoom bills a salon in (its plan, its add-ons, its email packs);
 *  - what a salon charges its own clients in (a booking paid online).
 */

/**
 * What KiraRoom bills in, lower case as Stripe takes it.
 *
 * The plan, add-on and pack prices are one list of amounts (PLAN_PRICES and
 * the catalogue rows), and those amounts are in the default country's
 * currency. So this is a constant, not something read from the salon: billing
 * a Mexican salon "49" in pesos because its country says MXN would be a
 * ninety-five per cent discount. A country with its own price list brings its
 * own currency with it, and this becomes a function of that list.
 */
export const PLATFORM_BILLING_CURRENCY = DEFAULT_COUNTRY_PACK.currency.toLowerCase();

export interface SalonCurrency {
  country?: string | null;
  currency?: string | null;
}

/**
 * What a salon charges its clients in, lower case, or null when the amount
 * must not be charged.
 *
 * It is the currency of the thing being charged (a service row carries its
 * own) or, failing that, the salon's. It has to be the currency of the
 * salon's country: a service priced "30" that somehow says USD would charge
 * the client thirty dollars for a thirty-euro haircut, and Stripe would let
 * it. Null means "do not take this payment online"; the caller says so in its
 * own words and the booking goes on without it.
 */
export function salonChargeCurrency(salon: SalonCurrency | null | undefined, rowCurrency?: string | null): string | null {
  const expected = countryPackOf(salon?.country).currency;
  const asked = (rowCurrency || salon?.currency || expected).trim().toUpperCase();
  return asked === expected ? expected.toLowerCase() : null;
}

/** The currency a salon's money is recorded in, upper case: the row's, the salon's, its country's. */
export function salonRecordCurrency(salon: SalonCurrency | null | undefined, rowCurrency?: string | null): string {
  return (rowCurrency || salon?.currency || countryPackOf(salon?.country).currency).trim().toUpperCase();
}
