/** "Cambiar de día" on the client's appointment page (components/booking/move-appointment.tsx). */

/** GET /public/appointments/:token/move-slots (backend dto/client-move.dto.ts). */
export interface MoveSlot {
  time: string;
  /** With somebody else of the team. */
  other: boolean;
  /** Whether she could still cancel online once moved there. */
  cancellable: boolean;
}

/** Whether a day (YYYY-MM-DD) is one the salon can be booked online on; an empty limit is none. */
export function isDayBetween(day: string, first: string, last: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  return (!first || day >= first) && (!last || day <= last);
}

/** Her professional's times, and those with somebody else. */
export function splitMoveSlots(slots: ReadonlyArray<MoveSlot>): { same: MoveSlot[]; other: MoveSlot[] } {
  return { same: slots.filter((s) => !s.other), other: slots.filter((s) => s.other) };
}
