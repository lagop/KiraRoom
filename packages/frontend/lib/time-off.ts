/**
 * Time off and salon closures in the panel: the labels, how a block reads,
 * the form's checks and the clash message. Pure, tested in time-off.spec.ts.
 *
 * Dates are the salon's calendar days ("YYYY-MM-DD") and times its clock
 * ("HH:MM"), as the server stores them (time-off-rules.ts there): nothing
 * here goes through a Date's time zone.
 */
import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");

export type TimeOffKind = "vacation" | "day_off" | "sick_leave" | "closure" | "other";

/** Only approved time off blocks the agenda; a request is pending until the salon answers it. */
export type TimeOffStatus = "approved" | "pending" | "rejected";

export interface TimeOff {
  id: string;
  /** Null: the whole salon is closed. */
  professionalId: string | null;
  professionalName?: string | null;
  /** A closure of one location only (multi-local); null: every location. */
  locationId?: string | null;
  locationName?: string | null;
  kind: TimeOffKind;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  /** Absent for staff on a colleague's absence. */
  note?: string | null;
  /** Absent from older answers: approved. */
  status?: TimeOffStatus;
  /** A professional asked for it (to the salon and to them only). */
  requested?: boolean;
  decidedAt?: string | null;
  /** The salon's word on the answer (why it was rejected). */
  decisionNote?: string | null;
}

export interface TimeOffInput {
  professionalId?: string | null;
  /** Closures only, multi-local: one location, or null for every location. Absent: not sent. */
  locationId?: string | null;
  kind: TimeOffKind;
  startDate: string;
  endDate: string;
  startTime?: string | null;
  endTime?: string | null;
  note?: string | null;
}

export interface TimeOffConflict {
  id: string;
  date: string;
  time: string;
  clientName: string;
  serviceNames: string[];
  professionalName: string;
  status: string;
}

const KINDS: TimeOffKind[] = ["vacation", "day_off", "sick_leave", "closure", "other"];

/** The kinds' names in a language (libTexts.timeOff.kinds). */
export function timeOffKindLabels(t: Translate = es): Record<TimeOffKind, string> {
  return Object.fromEntries(KINDS.map((k) => [k, t(`libTexts.timeOff.kinds.${k}`)])) as Record<TimeOffKind, string>;
}

/** In Spanish; timeOffKindLabels(t) for the salon's language. */
export const TIME_OFF_KIND_LABELS: Record<TimeOffKind, string> = timeOffKindLabels();

/** The kinds a professional's absence may be (a closure is the salon's). */
export const PERSONAL_KINDS: TimeOffKind[] = ["vacation", "day_off", "sick_leave", "other"];

/**
 * What a professional may ask for themselves: not a closure (the salon's),
 * and not sick leave -- they tell whoever runs the salon, who records it.
 */
export const REQUESTABLE_KINDS: TimeOffKind[] = ["vacation", "day_off", "other"];

/** The statuses' names in a language (libTexts.timeOff.status). */
export function timeOffStatusLabels(t: Translate = es): Record<TimeOffStatus, string> {
  return {
    approved: t("libTexts.timeOff.status.approved"),
    pending: t("libTexts.timeOff.status.pending"),
    rejected: t("libTexts.timeOff.status.rejected"),
  };
}

/** In Spanish; timeOffStatusLabels(t) for the salon's language. */
export const TIME_OFF_STATUS_LABELS: Record<TimeOffStatus, string> = timeOffStatusLabels();

/** The badge colours of each status (Tailwind classes). */
export const TIME_OFF_STATUS_STYLES: Record<TimeOffStatus, string> = {
  approved: "bg-green-100 text-green-800",
  pending: "bg-amber-100 text-amber-800",
  rejected: "bg-red-100 text-red-700",
};

export function statusOf(block: Pick<TimeOff, "status">): TimeOffStatus {
  return block.status ?? "approved";
}

/** Whether it blocks the agenda: approved only (pending and rejected requests do not). */
export function blocksAgenda(block: Pick<TimeOff, "status">): boolean {
  return statusOf(block) === "approved";
}

/** A professional may withdraw their own request only while nobody has answered it. */
export function canWithdraw(block: Pick<TimeOff, "status" | "requested">): boolean {
  return statusOf(block) === "pending";
}

/**
 * "Mis ausencias": what is current or ahead, and the answers of the last
 * weeks (a rejected request stays visible a while, with its reason), the
 * soonest first.
 */
export function myAbsences<T extends Pick<TimeOff, "startDate" | "endDate" | "startTime" | "status">>(
  rows: ReadonlyArray<T>,
  today: string,
): T[] {
  return rows
    .filter((b) => isCurrentOrUpcoming(b, today))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.startTime ?? "").localeCompare(b.startTime ?? ""));
}

/**
 * The body of a request: never a professional -- it is always the caller's
 * own, and the server takes it from the session.
 */
export function requestBody(input: TimeOffInput): Omit<TimeOffInput, "professionalId"> {
  return {
    kind: input.kind,
    startDate: input.startDate,
    endDate: input.endDate,
    startTime: input.startTime ?? null,
    endTime: input.endTime ?? null,
    note: input.note ?? null,
    ...(input.locationId !== undefined ? { locationId: input.locationId } : {}),
  };
}

/** Which locations a closure closes, for a salon with several; null otherwise. */
export function closureWhere(
  block: Pick<TimeOff, "locationId" | "locationName">,
  severalLocations: boolean,
  t: Translate = es,
): string | null {
  if (block.locationId) {
    return t("libTexts.timeOff.onlyLocation", {
      location: block.locationName?.trim() || t("libTexts.timeOff.aLocation"),
    });
  }
  return severalLocations ? t("libTexts.timeOff.allLocations") : null;
}

/**
 * Fired on window when a request is answered here, or a new one arrives by
 * the live notifications, so the menu badge recounts.
 */
export const TIME_OFF_REQUESTS_CHANGED = "kira:time-off-requests-changed";

/** Whether a live notification changes the requests waiting for an answer (a new one came in). */
export function changesPendingRequests(notification: { data?: Record<string, unknown> | null } | null | undefined): boolean {
  return notification?.data?.event === "time_off_requested";
}

/** The menu badge: nothing for none, "9+" past nine. */
export function pendingBadge(count: number): string | null {
  if (!(count > 0)) return null;
  return count > 9 ? "9+" : String(count);
}

/** What the salon reads after approving: what to move, if anything. */
export function approvedToast(
  name: string | null | undefined,
  conflicts: number,
  t: Translate = es,
): { title: string; description: string } {
  const who = name?.trim();
  return {
    title: who ? t("libTexts.timeOff.approvedOf", { name: who }) : t("libTexts.timeOff.approved"),
    description:
      conflicts === 0
        ? t("libTexts.timeOff.approvedNone")
        : conflicts === 1
          ? t("libTexts.timeOff.approvedOne")
          : t("libTexts.timeOff.approvedMany", { count: conflicts }),
  };
}

export const MAX_SPAN_DAYS = 366;

/** "ene", "feb"…: the short month names (libTexts.timeOff.months.m01…m12). */
function month(m: number, t: Translate): string {
  return t(`libTexts.timeOff.months.m${String(m).padStart(2, "0")}`);
}

function parts(day: string): [number, number, number] {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return [y, m, d];
}

/** "24 dic 2026" for a "YYYY-MM-DD" day. */
export function shortDay(day: string, withYear = true, t: Translate = es): string {
  const [y, m, d] = parts(day);
  return withYear ? `${d} ${month(m, t)} ${y}` : `${d} ${month(m, t)}`;
}

/** Days from `from` to `to`, both counted. */
export function daysInRange(from: string, to: string): number {
  const [y1, m1, d1] = parts(from);
  const [y2, m2, d2] = parts(to);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000) + 1;
}

/** `day` moved by `delta` calendar days ("YYYY-MM-DD"). */
export function addDays(day: string, delta: number): string {
  const [y, m, d] = parts(day);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

/** "24 dic 2026", "24–26 dic 2026", "30 dic 2026 – 2 ene 2027". */
export function dateRangeLabel(startDate: string, endDate: string, t: Translate = es): string {
  if (startDate === endDate) return shortDay(startDate, true, t);
  const [y1, m1] = parts(startDate);
  const [y2, m2, d2] = parts(endDate);
  if (y1 === y2 && m1 === m2) return `${parts(startDate)[2]}–${d2} ${month(m2, t)} ${y2}`;
  if (y1 === y2) return `${shortDay(startDate, false, t)} – ${shortDay(endDate, true, t)}`;
  return `${shortDay(startDate, true, t)} – ${shortDay(endDate, true, t)}`;
}

/** "Todo el día", "10:00–12:00", or "10:00–12:00 cada día" over several days. */
export function hoursLabel(
  block: Pick<TimeOff, "startTime" | "endTime"> & Partial<Pick<TimeOff, "startDate" | "endDate">>,
  t: Translate = es,
): string {
  if (!(block.startTime && block.endTime)) return t("libTexts.timeOff.allDay");
  const hours = `${block.startTime}–${block.endTime}`;
  return block.startDate && block.endDate && block.startDate !== block.endDate
    ? t("libTexts.timeOff.eachDay", { hours })
    : hours;
}

/** What the calendar writes on a block: "Vacaciones", "Salón cerrado — Navidad". */
export function calendarLabel(block: Pick<TimeOff, "professionalId" | "kind" | "note">, t: Translate = es): string {
  if (block.professionalId === null) {
    const note = block.note?.trim();
    return note ? t("libTexts.timeOff.salonClosedNote", { note }) : t("libTexts.timeOff.salonClosed");
  }
  return timeOffKindLabels(t)[block.kind] ?? t("libTexts.timeOff.kinds.other");
}

/** Still ahead or happening on `today`: what the lists show. */
export function isCurrentOrUpcoming(block: Pick<TimeOff, "endDate">, today: string): boolean {
  return block.endDate >= today;
}

/**
 * Why the form cannot be sent, in Spanish; null when it can. The same rules
 * the server applies (it answers 400 with these words otherwise).
 */
export function timeOffFormProblem(
  input: {
    startDate: string;
    endDate: string;
    allDay: boolean;
    startTime: string;
    endTime: string;
    note: string;
  },
  t: Translate = es,
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(input.endDate)) {
    return t("libTexts.timeOff.form.dates");
  }
  if (input.endDate < input.startDate) return t("libTexts.timeOff.form.endBeforeStart");
  if (daysInRange(input.startDate, input.endDate) > MAX_SPAN_DAYS) {
    return t("libTexts.timeOff.form.tooLong", { max: MAX_SPAN_DAYS });
  }
  if (!input.allDay) {
    if (!/^\d{2}:\d{2}$/.test(input.startTime) || !/^\d{2}:\d{2}$/.test(input.endTime)) {
      return t("libTexts.timeOff.form.times");
    }
    if (input.endTime <= input.startTime) return t("libTexts.timeOff.form.endTimeBeforeStart");
  }
  if (input.note.trim().length > 200) return t("libTexts.timeOff.form.noteTooLong");
  return null;
}

/** "Esta cita coincide…" / "Estas 3 citas coinciden…", for the confirmation. */
export function conflictTitle(count: number, what: "ausencia" | "cierre", t: Translate = es): string {
  const kind = what === "cierre" ? "Closure" : "Absence";
  return count === 1
    ? t(`libTexts.timeOff.conflictOne${kind}`)
    : t(`libTexts.timeOff.conflictMany${kind}`, { count });
}

/** One clash as a line: "14 dic 2026 · 10:00 · Lucía Pérez · Corte, Color (Ana Gil)". */
export function conflictLine(c: TimeOffConflict, t: Translate = es): string {
  const services = c.serviceNames.length ? ` · ${c.serviceNames.join(", ")}` : "";
  const who = c.professionalName ? ` (${c.professionalName})` : "";
  return `${shortDay(c.date, true, t)} · ${c.time} · ${c.clientName}${services}${who}`;
}

/** An appointment still booked inside approved time off ahead (GET /time-off/conflicts). */
export interface UpcomingTimeOffConflict extends TimeOffConflict {
  timeOff: Pick<
    TimeOff,
    | "id"
    | "professionalId"
    | "professionalName"
    | "kind"
    | "startDate"
    | "endDate"
    | "startTime"
    | "endTime"
    | "locationId"
    | "locationName"
  >;
}

/** GET /appointments/:id/free-professionals: who could take a caught appointment. */
export interface FreeProfessionals {
  /** False: a visit whose services each have their professional (moved from the agenda). */
  reassignable: boolean;
  reason?: string;
  professionals: Array<{ id: string; name: string }>;
}

/** What the client reads when the salon cancels for time off and writes no reason (the server's default). */
export const TIME_OFF_CANCEL_REASON = "No podremos atenderte en ese horario.";

/**
 * Who is free for every one of several appointments: the colleagues the
 * whole selection can go to at once, in the first list's order. A list
 * that cannot be reassigned leaves nobody.
 */
export function freeForAll(lists: ReadonlyArray<FreeProfessionals>): Array<{ id: string; name: string }> {
  if (lists.length === 0 || lists.some((l) => !l.reassignable)) return [];
  const [first, ...rest] = lists;
  return first.professionals.filter((p) => rest.every((l) => l.professionals.some((q) => q.id === p.id)));
}

/**
 * A request whose last day is already gone: nobody can be booked on it, so
 * the server refuses it (the salon's day; the browser's is close enough to
 * say so before sending).
 */
export function isPastRequest(endDate: string, today: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(endDate) && endDate < today;
}

/**
 * The approved time off of other professionals that touches the days of
 * `request`: who else is away, for the salon to weigh before approving. No
 * closures (the salon's, not someone's), soonest first.
 */
export function othersAway<T extends TimeOff>(blocks: ReadonlyArray<T>, request: Pick<TimeOff, "id" | "professionalId" | "startDate" | "endDate">): T[] {
  return blocks
    .filter(
      (b) =>
        b.id !== request.id &&
        b.professionalId !== null &&
        b.professionalId !== request.professionalId &&
        blocksAgenda(b) &&
        b.startDate <= request.endDate &&
        request.startDate <= b.endDate,
    )
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.professionalName ?? "").localeCompare(b.professionalName ?? ""));
}

/** The agenda on `day`, with an appointment's drawer open when one is given. */
export function agendaLink(day: string, appointmentId?: string): string {
  const params = new URLSearchParams({ date: day });
  if (appointmentId) params.set("appointment", appointmentId);
  return `/dashboard/appointments?${params.toString()}`;
}

/** What a manager may do with a row of a professional's file: answer a request in Solicitudes, or edit/delete. */
export function managerRowActions(block: Pick<TimeOff, "status">): "answer" | "edit" {
  return statusOf(block) === "pending" ? "answer" : "edit";
}
