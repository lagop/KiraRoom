import type { Translate } from "./translate";

/** "Último día: 15 mar 2027", and once it is past, that they have left and still take a place in the team. */
export function lastDayLabel(
  terminationDate: string,
  locale: string,
  t: Translate,
  today: string = new Date().toISOString().slice(0, 10),
): string {
  const day = terminationDate.slice(0, 10);
  const date = new Date(`${day}T12:00:00.000Z`).toLocaleDateString(locale, {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return day < today ? t("professionals.list.leftOn", { date }) : t("professionals.list.lastDayOn", { date });
}
