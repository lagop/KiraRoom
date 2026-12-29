import { salonLocalHour } from "../common/salon-clock";

/** KiraRoom writes to a salon's owner only from 09:00 to 19:59 on the salon's clock. */
export const SEND_FROM_HOUR = 9;
export const SEND_UNTIL_HOUR = 20;

export function withinSendingHours(now: Date, timeZone: string | null | undefined): boolean {
  const hour = salonLocalHour(now, timeZone);
  return hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
}
