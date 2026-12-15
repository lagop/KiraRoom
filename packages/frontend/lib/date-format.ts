/**
 * How a salon writes dates and plain numbers: the locale of its country
 * (Spain: es-ES, Mexico: es-MX), in the salon's language. A salon whose
 * panel is in English gets English words with its country's order
 * ("15 December 2026"). With nothing known, the default country's,
 * which is what the panel always wrote.
 *
 * No React here: screens get it from useSalonDateLocale() (salon-money.ts),
 * pure helpers take it as their last argument.
 */
import { moneyFormatOf } from "./money-format";
import { salonLanguage } from "./translate";

/** The default country's locale (Spain's). */
export const DEFAULT_LOCALE: string = moneyFormatOf(null).locale as string;

const ENGLISH_FALLBACK = "en-GB";

export function dateLocaleOf(salon?: { country?: string | null; language?: string | null } | null): string {
  const countryLocale = moneyFormatOf({ country: salon?.country }).locale as string;
  if (salonLanguage(salon?.language) !== "en") return countryLocale;
  // English with the country's conventions where the browser knows them
  // (en-ES); otherwise British English, day before month like the rest of
  // Europe, never the US order.
  const region = countryLocale.split("-")[1];
  const english = region ? `en-${region}` : ENGLISH_FALLBACK;
  try {
    return new Intl.DateTimeFormat(english).resolvedOptions().locale === english ? english : ENGLISH_FALLBACK;
  } catch {
    return ENGLISH_FALLBACK;
  }
}
