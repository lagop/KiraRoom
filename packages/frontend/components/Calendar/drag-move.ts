/**
 * What dropping an appointment on the calendar means: where it goes, whether
 * this user may put it there, and what to say when the server refuses.
 * Pure, so it is tested without the browser (drag-move.spec.ts).
 */
import { translatorFor, type TextParams } from "../../lib/translate";

/** The panel's translator; Spanish when none is given (the spec). */
type Translate = (key: string, params?: TextParams) => string;
const spanish = translatorFor("es");

/** Height of a 15-minute row in the time grid (TimeGrid: 96px per hour). */
export const PX_PER_QUARTER = 24;

/**
 * When a press on an appointment becomes a drag. Without a threshold every
 * press started one: the block was swapped for its drag copy and dnd-kit
 * swallowed the click, so clicking an appointment often did nothing.
 * - mouse: after moving a few pixels, well under half a row, so any drag
 *   long enough to change the time still starts;
 * - touch (the grid shows from tablet width): press and hold, so a tap opens
 *   the appointment and a swipe scrolls the day.
 */
export const DRAG_START = {
  mouse: { distance: 6 },
  touch: { delay: 250, tolerance: 8 },
} as const;

export function minutesFromDrag(deltaY: number): number {
  return Math.round(deltaY / PX_PER_QUARTER) * 15;
}

/**
 * The professional column the block was dropped on: the drop target's data,
 * or the column id ("professional-column-<id>"); else the current one.
 */
export function droppedOnProfessional(
  over: { id?: unknown; data?: { current?: { professionalId?: string } | null } } | null | undefined,
  currentProfessionalId: string,
): string {
  const fromData = over?.data?.current?.professionalId;
  if (fromData) return fromData;
  const id = typeof over?.id === "string" ? over.id : "";
  if (id.startsWith("professional-column-")) return id.slice("professional-column-".length);
  return currentProfessionalId;
}

export type MovePlan =
  | { kind: "none" }
  | { kind: "refuse"; message: string }
  | { kind: "move"; professionalId: string; start: Date; end: Date };

export function planMove(input: {
  start: string;
  end: string;
  professionalId: string;
  newProfessionalId: string;
  minutesDelta: number;
  /** A professional moves their own appointments within their own column. */
  isStaff: boolean;
}, t: Translate = spanish): MovePlan {
  const changedColumn = input.newProfessionalId !== input.professionalId;
  if (!changedColumn && input.minutesDelta === 0) return { kind: "none" };
  if (changedColumn && input.isStaff) {
    return { kind: "refuse", message: t("appointments.calendarView.drag.staffOwnColumn") };
  }
  const start = new Date(new Date(input.start).getTime() + input.minutesDelta * 60_000);
  const end = new Date(new Date(input.end).getTime() + input.minutesDelta * 60_000);
  return { kind: "move", professionalId: input.newProfessionalId, start, end };
}

/** What the salon reads when a move fails: the server's reason when it gave one. */
export function moveErrorText(error: unknown, t: Translate = spanish): string {
  const message = error instanceof Error ? error.message : "";
  if (message && !/^API Error|Failed to fetch|NetworkError/i.test(message)) return message;
  return t("appointments.calendarView.drag.moveFailed");
}

/**
 * Whether the server's refusal is one an owner or manager may confirm: in
 * the past, outside the hours, on a closed day (never an overlap).
 */
export function mayConfirmOutsideHours(error: unknown, role: string | null | undefined): boolean {
  return (role === "owner" || role === "admin") && (error as { code?: string } | null)?.code === "OUTSIDE_HOURS";
}

/** One service block of a multi-service visit, as the calendar holds it. */
export interface VisitBlock {
  id: string;
  serviceName?: string;
  start: string;
  end: string;
  isParallel?: boolean;
}

export type ServiceOnlyEffect =
  | { kind: "same" }
  | { kind: "wait"; minutes: number; before: string; after: string }
  | { kind: "two-places"; with: string };

/**
 * What moving only one service of a visit does to the client, shown before
 * the owner confirms: she would wait between two services (and how long), or
 * be in two at once (refused). Parallel services may overlap by design.
 */
export function serviceOnlyEffect(
  blocks: VisitBlock[],
  draggedId: string,
  minutesDelta: number,
  t: Translate = spanish,
): ServiceOnlyEffect {
  const shift = (iso: string) => new Date(new Date(iso).getTime() + minutesDelta * 60_000).getTime();
  const after = blocks.map((b) =>
    b.id === draggedId ? { ...b, s: shift(b.start), e: shift(b.end) } : { ...b, s: new Date(b.start).getTime(), e: new Date(b.end).getTime() },
  );
  const moved = after.find((b) => b.id === draggedId)!;
  if (!moved.isParallel) {
    const clash = after.find((b) => b.id !== draggedId && !b.isParallel && b.s < moved.e && moved.s < b.e);
    if (clash) return { kind: "two-places", with: clash.serviceName ?? t("appointments.calendarView.drag.otherService") };
  }
  const gaps = (list: typeof after) => {
    const serial = list.filter((b) => !b.isParallel).sort((x, y) => x.s - y.s);
    let worst = { minutes: 0, before: "", after: "" };
    for (let i = 1; i < serial.length; i++) {
      const gap = Math.round((serial[i].s - serial[i - 1].e) / 60_000);
      if (gap > worst.minutes) worst = { minutes: gap, before: serial[i - 1].serviceName ?? "", after: serial[i].serviceName ?? "" };
    }
    return worst;
  };
  const was = gaps(blocks.map((b) => ({ ...b, s: new Date(b.start).getTime(), e: new Date(b.end).getTime() })));
  const now = gaps(after);
  if (now.minutes > was.minutes) return { kind: "wait", ...now };
  return { kind: "same" };
}

/** The sentence under "Mover solo este servicio". */
export function serviceOnlyText(effect: ServiceOnlyEffect, t: Translate = spanish): string {
  switch (effect.kind) {
    case "two-places":
      return t("appointments.calendarView.drag.twoPlaces", { service: effect.with });
    case "wait":
      return t("appointments.calendarView.drag.wait", {
        minutes: effect.minutes,
        before: effect.before || t("appointments.calendarView.drag.aService"),
        after: effect.after || t("appointments.calendarView.drag.theNext"),
      });
    default:
      return t("appointments.calendarView.drag.noWait");
  }
}
