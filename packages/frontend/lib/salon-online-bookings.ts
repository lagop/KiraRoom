/** A salon's online bookings of the last 24 hours against its limit (GET /saas/tenants/:id/online-bookings). */
export interface SalonOnlineBookings {
  made: number;
  lastHour: number;
  cancelled: number;
  people: number;
  newPeople: number;
  limit: number;
  warnAt: number;
  automatic: number;
  override: number | null;
  professionals: number;
}

/** The server's range (set-tenant-online-bookings.dto.ts). */
export const ONLINE_BOOKINGS_MIN = 10;
export const ONLINE_BOOKINGS_MAX = 5000;

/** What was typed as a limit, or null when it is not one. */
export function parseOnlineBookingsLimit(typed: string): number | null {
  const text = typed.trim();
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  return n >= ONLINE_BOOKINGS_MIN && n <= ONLINE_BOOKINGS_MAX ? n : null;
}

export function onlineBookingsLevel(day: Pick<SalonOnlineBookings, "made" | "limit" | "warnAt">): "ok" | "high" | "reached" {
  if (day.made >= day.limit) return "reached";
  return day.made >= day.warnAt ? "high" : "ok";
}
