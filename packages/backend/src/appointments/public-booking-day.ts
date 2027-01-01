import { addressesTriedKey, bookingDayStart, capOfSalon, FROM_OUTSIDE, SALON_CAP_SELECT, type SalonDailyCap } from "./public-booking-caps";

/**
 * A salon's online bookings of the last 24 hours against its cap, for the
 * alert to KiraRoom and the console: enough to tell a good campaign (many
 * different people, hardly any cancelled) from somebody filling the diary.
 * Counts only, nobody's details.
 */
export interface SalonBookingDay extends SalonDailyCap {
  made: number;
  lastHour: number;
  cancelled: number;
  /** Different clients among them, and how many were not on file before. */
  people: number;
  newPeople: number;
}

export async function salonBookingDay(
  db: { appointment: { findMany(args: any): Promise<any[]> }; tenant: { findUnique(args: any): Promise<any> } },
  tenantId: string,
  now: Date = new Date(),
): Promise<SalonBookingDay> {
  const since = bookingDayStart(now);
  const [salon, rows] = await Promise.all([
    db.tenant.findUnique({ where: { id: tenantId }, select: SALON_CAP_SELECT }),
    db.appointment.findMany({
      where: { tenantId, ...FROM_OUTSIDE, createdAt: { gt: since } },
      select: { createdAt: true, status: true, clientId: true, client: { select: { createdAt: true } } },
    }),
  ]);
  const people = new Map<string, boolean>();
  for (const r of rows) people.set(r.clientId, !!r.client && r.client.createdAt > since);
  const anHourAgo = now.getTime() - 3_600_000;
  return {
    ...capOfSalon(salon),
    made: rows.length,
    lastHour: rows.filter((r) => r.createdAt.getTime() > anHourAgo).length,
    cancelled: rows.filter((r) => r.status === "cancelled").length,
    people: people.size,
    newPeople: [...people.values()].filter(Boolean).length,
  };
}

/** Different connections that tried to book in the salon today and yesterday (UTC days). */
export async function addressesTried(
  redis: { get(key: string): Promise<string | null> } | undefined,
  tenantId: string,
  now: Date = new Date(),
): Promise<{ today: number; yesterday: number } | null> {
  if (!redis) return null;
  const count = async (at: Date) => Number((await redis.get(addressesTriedKey(tenantId, at))) ?? 0) || 0;
  return { today: await count(now), yesterday: await count(bookingDayStart(now)) };
}
