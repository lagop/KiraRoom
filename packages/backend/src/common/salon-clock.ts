import { DEFAULT_COUNTRY_PACK } from "@kira/shared";

/**
 * The hour (0-23) at `now` on a salon's own clock.
 *
 * The server runs in UTC, and a job that runs "at seven" runs at seven UTC:
 * eight or nine in Madrid, one in the morning in Mexico City. Anything a
 * person receives is sent by the salon's clock instead: the job runs every
 * hour and takes the salons for which it is the right hour.
 *
 * A salon with no zone, or one the runtime does not know, is read on the
 * default country's clock.
 */
export function salonLocalHour(now: Date, timeZone: string | null | undefined): number {
  const hourIn = (tz: string) =>
    Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hourCycle: "h23" })
        .formatToParts(now)
        .find((p) => p.type === "hour")?.value,
    );
  try {
    return hourIn(timeZone || DEFAULT_COUNTRY_PACK.defaultTimezone);
  } catch {
    return hourIn(DEFAULT_COUNTRY_PACK.defaultTimezone);
  }
}

/** True when it is `hour` o'clock (any minute of it) on the salon's clock. */
export function isSalonLocalHour(now: Date, timeZone: string | null | undefined, hour: number): boolean {
  return salonLocalHour(now, timeZone) === hour;
}
