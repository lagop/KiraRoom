/**
 * The date-fns locale for a salon's date locale (lib/date-format.ts), for
 * the calendars that write dates with date-fns and react-day-picker.
 * Spanish (es-ES, es-MX…) gets date-fns' Spanish, English (en-GB, en-ES…)
 * British English (day before month); anything else, Spanish, which is
 * what the calendars always wrote.
 *
 * No React here: screens pass useSalonDateLocale().
 */
import { enGB, es } from "date-fns/locale";

export type DateFnsLocale = typeof es;

export function dateFnsLocaleOf(locale: string | null | undefined): DateFnsLocale {
  const language = (locale ?? "").toLowerCase().split("-")[0];
  return language === "en" ? enGB : es;
}

/**
 * "lunes 15 de diciembre" in Spanish, "Monday 15 December" in English: the
 * Spanish pattern's literal "de" would read wrong in English.
 */
export function weekdayDayMonthPattern(locale: DateFnsLocale): string {
  return locale === es ? "EEEE d 'de' MMMM" : "EEEE d MMMM";
}
