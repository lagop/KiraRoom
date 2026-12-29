import type { AgendaFocus } from "./home-dashboard";

/**
 * What the appointments page asks the server for: only what it is about to
 * show. It used to ask for every appointment of the salon and filter them in
 * the browser: 13 MB for a team of four with half a year of history, and past
 * the server's 5,000 rows the oldest ones were missing with no warning.
 *
 * Days are "YYYY-MM-DD". Pure, so it can be tested without the page.
 */
export interface AppointmentsQuery {
  startDate?: string;
  endDate?: string;
  status?: string;
  /** "true": visits not cancelled whose payment is not settled. */
  unpaid?: string;
  /** "true": neither completed, cancelled nor a no-show. */
  unclosed?: string;
  searchQuery?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Up to the end of a day: a visit's date may be stored with a time of day. */
const endOf = (day: string) => `${day}T23:59:59.999Z`;

/** The first and last day of the month `date` is in. */
export function monthRange(date: Date): { startDate: string; endDate: string } {
  const y = date.getFullYear();
  const m = date.getMonth();
  const last = new Date(y, m + 1, 0).getDate();
  return { startDate: `${y}-${pad(m + 1)}-01`, endDate: endOf(`${y}-${pad(m + 1)}-${pad(last)}`) };
}

/**
 * The month before or after. Always its 1st: setMonth() on 31 January gave
 * "31 February", that is, March, and February could not be reached.
 */
export function shiftMonth(date: Date, months: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + months, 1);
}

/** The calendar day before a "YYYY-MM-DD". */
export function dayBefore(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** Whether a day typed in the filter is finished: "0002-03-28" is a year half typed. */
export function isWholeDay(day: string): boolean {
  return /^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(day.trim());
}

/** The list: Inicio's "Ver todas", else the day picked, else the month shown. */
export function appointmentsListQuery(view: {
  focus: AgendaFocus | null;
  day: string;
  month: Date;
  today: string;
}): AppointmentsQuery {
  if (view.focus === "pending") return { status: "pending", startDate: view.today };
  if (view.focus === "unpaid") return { unpaid: "true", endDate: endOf(view.today) };
  if (view.focus === "unclosed") return { unclosed: "true", endDate: endOf(dayBefore(view.today)) };
  const day = view.day.trim();
  if (day) return { startDate: day, endDate: endOf(day) };
  return monthRange(view.month);
}

/** "Buscar cita de clienta": name, email or phone, in the month shown. */
export function clientAppointmentsQuery(term: string, month: Date): AppointmentsQuery {
  return { searchQuery: term.trim(), ...monthRange(month) };
}
