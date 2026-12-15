/**
 * Money as the salon writes it, for the panel: its currency, in its
 * country's locale (moneyFormatOf in @kira/shared). No React here, so the
 * specs and the server components can use it; the hook is in salon-money.ts.
 *
 * Every helper that writes money takes a `MoneyFormat` last, `{}` when none
 * is given, which is the default country's (Spain: "35,00 €"), so a screen
 * that does not pass one yet writes what it always wrote.
 */
import { formatMoney, formatMoneyCents, moneyFormatOf, type MoneyFormat } from "@kira/shared";

export type { MoneyFormat };
export { formatMoney, formatMoneyCents, moneyFormatOf };

/** The locale and currency a format resolves to (the default country's where it says nothing). */
export function resolveMoneyFormat(format: MoneyFormat = {}): { locale: string; currency: string } {
  const fallback = moneyFormatOf(null);
  return {
    locale: (format.locale || fallback.locale) as string,
    currency: (format.currency || fallback.currency) as string,
  };
}

/** The currency's sign as the salon writes it, for a field's label: "€", "$", "US$". */
export function currencySymbol(format: MoneyFormat = {}): string {
  const { locale, currency } = resolveMoneyFormat(format);
  try {
    const part = new Intl.NumberFormat(locale, { style: "currency", currency })
      .formatToParts(0)
      .find((p) => p.type === "currency");
    return part?.value ?? currency;
  } catch {
    return currency;
  }
}

/**
 * Cents with thousands always grouped ("1.234,56 €"): Spanish only groups
 * from 10.000 on. Browsers without useGrouping "always" fall back to the
 * default grouping.
 */
const grouped = new Map<string, Intl.NumberFormat>();
export function formatMoneyCentsGrouped(cents: number | null | undefined, format: MoneyFormat = {}): string {
  const { locale, currency } = resolveMoneyFormat(format);
  const key = `${locale}|${currency}`;
  let f = grouped.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      ...({ useGrouping: "always" } as unknown as Intl.NumberFormatOptions),
    });
    grouped.set(key, f);
  }
  const value = typeof cents === "number" && Number.isFinite(cents) ? cents : 0;
  return f.format(Math.round(value) / 100);
}

/** A plain number in the salon's locale: 37.5 -> "37,5". */
export function formatNumber(value: number, format: MoneyFormat = {}, options: Intl.NumberFormatOptions = {}): string {
  return new Intl.NumberFormat(resolveMoneyFormat(format).locale, options).format(value);
}

/**
 * An amount in the salon's currency without decimals when it is whole, for the
 * limits written inside a sentence: whole amounts drop the cents (1, 10000), others keep them (0.5).
 */
export function formatMoneyShort(amount: number, format: MoneyFormat = {}): string {
  const { locale, currency } = resolveMoneyFormat(format);
  const whole = Number.isInteger(amount);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(amount);
}
