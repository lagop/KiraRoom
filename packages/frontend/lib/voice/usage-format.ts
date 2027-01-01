/** "2027-01-01" → "1 de enero", in the salon's language. The day is already the salon's: no time zone moves it. */
export function formatDay(day: string, locale: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : date.toLocaleDateString(locale, { day: "numeric", month: "long", timeZone: "UTC" });
}
