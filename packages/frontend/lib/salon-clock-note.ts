import { countryPackOf } from "@kira/shared";

/**
 * "Hora de Canarias" next to a booking's hours, only for whoever has their
 * phone on another time: the hours are always the salon's, and a client in
 * Madrid booking in Las Palmas read 10:00 as her own.
 */

/** Minutes ahead of UTC on that clock at that instant; null for a zone the browser does not know. */
export function zoneOffsetMinutes(instant: Date, timeZone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    }).formatToParts(instant);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
    return Math.round((wall - instant.getTime()) / 60_000);
  } catch {
    return null;
  }
}

const CANARY = "Atlantic/Canary";

function clockName(timeZone: string): string {
  if (timeZone === CANARY) return "bookingPublic.salon_clock.canary";
  return countryPackOf("ES").timezones.includes(timeZone)
    ? "bookingPublic.salon_clock.mainland"
    : "bookingPublic.salon_clock.other";
}

/**
 * The message key to show by the hours of `day` ("YYYY-MM-DD"), or null when
 * the device keeps the salon's time that day. Read in the browser only.
 */
export function salonClockNoteKey(
  timeZone: string | null | undefined,
  day: string | null | undefined,
  deviceOffset: (instant: Date) => number = (instant) => -instant.getTimezoneOffset(),
): string | null {
  if (!timeZone || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const noon = new Date(`${day}T12:00:00.000Z`);
  if (Number.isNaN(noon.getTime())) return null;
  const salon = zoneOffsetMinutes(noon, timeZone);
  if (salon === null || salon === deviceOffset(noon)) return null;
  return clockName(timeZone);
}
