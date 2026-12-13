import { BadRequestException } from "@nestjs/common";
import { COUNTRY_PACKS, countryPackOf } from "@kira/shared";
import { clientText as t } from "../translations/client-texts";

/**
 * The currency a salon's rows are written in: its country's.
 *
 * `"EUR"` was typed where a service, a product, a sale, a payment or an
 * invoice is stored, and three more creations left it to the column's
 * default. The amount on those rows is only a number; the currency beside it
 * is what says how much money it is, so it has to come from the salon and
 * not from the line of code that happens to write the row.
 *
 * It is the country's currency and not `tenant.currency`: the «Moneda»
 * setting is gone because a salon that picked another one had its prices
 * relabelled and was still charged in euros. A stored value left over from
 * then must not decide what a new invoice says.
 */
export function salonCurrency(salon: { country?: string | null } | null | undefined): string {
  return countryPackOf(salon?.country).currency;
}

/** Every currency some country's pack charges in: what a request may name at all. */
export const SUPPORTED_CURRENCIES: readonly string[] = [
  ...new Set(Object.values(COUNTRY_PACKS).map((pack) => pack.currency)),
];

interface TenantCountryReader {
  tenant: {
    findUnique(args: { where: { id: string }; select: { country: true } }): Promise<{ country: string | null } | null>;
  };
}

/** `salonCurrency` for a salon known only by its id. Works inside a transaction: pass `tx`. */
export async function salonCurrencyById(db: TenantCountryReader, tenantId: string): Promise<string> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { country: true } });
  return salonCurrency(tenant);
}

/**
 * The salon's currency, refusing a request that names another one.
 *
 * A service saved as USD in a salon that charges in euros would be shown as
 * dollars and charged as euros (or, online, not charged at all). Nothing is
 * converted anywhere, so the only right answer to "store this in another
 * currency" is no.
 */
export function salonCurrencyOrRefuse(currency: string, asked: string | null | undefined): string {
  if (asked && asked.trim().toUpperCase() !== currency) {
    throw new BadRequestException(t("common.error.currencyMismatch", { currency }));
  }
  return currency;
}
