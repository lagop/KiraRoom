/**
 * The trial's days left, counted on the salon's calendar, for the header chip
 * ("Prueba: quedan N días") and the trial banner, so both say the same number.
 *
 * Days left = calendar days from the salon's today to the trial's last day.
 * The day the trial ends is "el último día" (0). A trial that ends exactly at
 * the salon's midnight ends with the day before. 14 days on the signup day.
 *
 * After the trial, during its margin (TRIAL_GRACE_DAYS), the chip counts the
 * margin's days instead: "Margen: quedan N días", amber, red from 1 day left.
 *
 * No React and no Next imports, so lib/trial-countdown.spec.ts can run it.
 */
import { inTrialGrace, trialAccessUntil } from "@kira/shared";

const DAY_MS = 24 * 60 * 60 * 1000;
const FALLBACK_ZONE = "Europe/Madrid";

/** "YYYY-MM-DD" of `instant` on the calendar of `timeZone` (Madrid when unknown or invalid). */
export function dayInTimeZone(instant: number, timeZone: string | null | undefined): string {
  const format = (zone: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(instant));
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  };
  try {
    return format(timeZone || FALLBACK_ZONE);
  } catch {
    return format(FALLBACK_ZONE);
  }
}

/** Whole days from one "YYYY-MM-DD" to another. */
export function daysBetween(from: string, to: string): number {
  const utc = (day: string) => {
    const [y, m, d] = day.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(to) - utc(from)) / DAY_MS);
}

/**
 * Days left in the trial on the salon's calendar: 0 on its last day, null
 * once it has ended (or with no valid end date).
 */
export function trialDaysLeftInZone(
  trialEnd: string | null | undefined,
  now: Date,
  timeZone: string | null | undefined,
): number | null {
  if (!trialEnd) return null;
  const end = new Date(trialEnd).getTime();
  if (Number.isNaN(end) || end <= now.getTime()) return null;
  // The last instant of the trial: one ending at 00:00 ends with the day before.
  const lastDay = dayInTimeZone(end - 1, timeZone);
  const today = dayInTimeZone(now.getTime(), timeZone);
  return Math.max(0, daysBetween(today, lastDay));
}

/** From this many days left the chip turns amber. */
export const TRIAL_CHIP_AMBER_DAYS = 3;

export interface TrialChipInput {
  role: string | null | undefined;
  /** The status comes from the server (not only from the token). */
  confirmed: boolean;
  subscriptionStatus: string;
  inTrial: boolean;
  trialEnd: string | null;
  /** A paid plan was already chosen during the trial: nothing to count down. */
  subscribed: boolean;
  timezone: string | null;
  now: Date;
}

export interface TrialChip {
  /** The trial's own days, or the margin's after it ended. */
  kind: "trial" | "grace";
  days: number;
  tone: "neutral" | "amber" | "red";
  /** Facturación is the owner's (admins are answered 403): only hers is a link. */
  link: boolean;
}

/**
 * The header chip: owner and admins, while the salon is trialing and the
 * trial (or its margin) has not ended, unless a plan was already chosen.
 * Hidden for staff and until the server has confirmed the status (no flash
 * for a paying salon). `inTrial` is the server's: the trial's access, its
 * margin included.
 */
export function trialChip(input: TrialChipInput): TrialChip | null {
  if (input.role !== "owner" && input.role !== "admin") return null;
  if (!input.confirmed || input.subscriptionStatus !== "trialing" || !input.inTrial || input.subscribed) return null;
  if (inTrialGrace(input.subscriptionStatus, input.trialEnd, input.now)) {
    const until = trialAccessUntil(input.trialEnd);
    const days = trialDaysLeftInZone(until ? until.toISOString() : null, input.now, input.timezone);
    if (days === null) return null;
    return { kind: "grace", days, tone: days <= 1 ? "red" : "amber", link: input.role === "owner" };
  }
  const days = trialDaysLeftInZone(input.trialEnd, input.now, input.timezone);
  if (days === null) return null;
  return {
    kind: "trial",
    days,
    tone: days <= TRIAL_CHIP_AMBER_DAYS ? "amber" : "neutral",
    link: input.role === "owner",
  };
}

/** The message key for the chip's text: "último día", "queda 1 día", "quedan N días". */
export function trialChipKey(days: number): "trialChip.lastDay" | "trialChip.oneDay" | "trialChip.days" {
  if (days <= 0) return "trialChip.lastDay";
  return days === 1 ? "trialChip.oneDay" : "trialChip.days";
}

/** The same for the margin: "Margen: último día", "Margen: queda 1 día", "Margen: quedan N días". */
export function graceChipKey(days: number): "trialChip.graceLastDay" | "trialChip.graceOneDay" | "trialChip.graceDays" {
  if (days <= 0) return "trialChip.graceLastDay";
  return days === 1 ? "trialChip.graceOneDay" : "trialChip.graceDays";
}
