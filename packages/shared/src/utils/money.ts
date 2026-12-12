import { countryPackOf, DEFAULT_COUNTRY_PACK } from '../countries';

/**
 * Money as the salon's country writes it.
 *
 * There were fifteen of these, each with `"es-ES"` and `"EUR"` typed in, in
 * the dashboard, the emails and the invoice PDF. They agreed with each other
 * only because there was one country. This is the one they all become: the
 * locale and the currency are arguments, and the defaults come from the
 * default country's pack instead of from a literal.
 *
 * For a Spanish salon the output is, character for character, what
 * `Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" })` gave.
 */
export interface MoneyFormat {
  /** ISO 4217. Defaults to the default country's currency. */
  currency?: string | null;
  /** BCP 47. Defaults to the default country's locale. */
  locale?: string | null;
}

const formatters = new Map<string, Intl.NumberFormat>();

function formatterFor(locale: string, currency: string): Intl.NumberFormat {
  const key = `${locale}|${currency}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, { style: 'currency', currency });
    formatters.set(key, formatter);
  }
  return formatter;
}

/** An amount in major units (euros, pesos): 35 -> "35,00 €". */
export function formatMoney(amount: number | string | null | undefined, format: MoneyFormat = {}): string {
  const n = typeof amount === 'string' ? Number(amount) : amount;
  const value = typeof n === 'number' && Number.isFinite(n) ? n : 0;
  const locale = format.locale || DEFAULT_COUNTRY_PACK.locale;
  const currency = format.currency || DEFAULT_COUNTRY_PACK.currency;
  try {
    return formatterFor(locale, currency).format(value);
  } catch {
    // A stored currency that is not an ISO code: show it rather than throw.
    return `${value} ${currency}`;
  }
}

/** An amount in minor units (cents): 3500 -> "35,00 €". */
export function formatMoneyCents(cents: number | string | null | undefined, format: MoneyFormat = {}): string {
  const n = typeof cents === 'string' ? Number(cents) : cents;
  return formatMoney(typeof n === 'number' && Number.isFinite(n) ? n / 100 : 0, format);
}

/**
 * How a salon writes money: its own currency, in its country's locale.
 *
 * The currency is the salon's when it has one, because it is stored per
 * tenant; the locale always comes from the country.
 */
export function moneyFormatOf(salon: { country?: string | null; currency?: string | null } | null | undefined): Required<MoneyFormat> {
  const pack = countryPackOf(salon?.country);
  return { currency: salon?.currency || pack.currency, locale: pack.locale };
}
