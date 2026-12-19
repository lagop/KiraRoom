import { AppointmentSource } from "@prisma/client";
import { addDays, salonToday } from "../analytics/analytics-metrics";
import { salonInstant } from "../appointments/salon-time";
import { CONSOLE_TIME_ZONE, percentOf } from "./platform-metrics";
import { isoWeek } from "./weekly/weekly-digest.service";
import { signupChannel } from "../growth/signup-origin";
import type { LeadSummary } from "../growth/leads/leads.service";

/**
 * The activation funnel in the console («Activación», GET /platform/activation):
 * from signup to the first payment, per signup week. Pure helpers, so the
 * rules can be tested without a database; the queries are in
 * ActivationFunnelService.
 *
 * Every step is read from the tables, not only from product_events, so
 * salons from before the events existed count too. Test bookings (the
 * wizard's, D27) and test clients never count, and internal salons are left
 * out (COUNTABLE_TENANT_WHERE).
 *
 * What "first booking" means, because three places use the words:
 * - The checklist item `first_booking` (onboarding-detector.service.ts):
 *   any non-test appointment, whoever entered it. Unchanged.
 * - The `first_booking_received` product event (AppointmentsService
 *   afterAppointmentCreated): the first non-test appointment created
 *   through the app, from the panel or online. Imported appointments do not
 *   fire it (the importer writes rows directly), nor do test bookings.
 * - Here, two steps: `firstAppointment` = the first non-test appointment of
 *   any source (imported ones included: the salon moved its agenda in), and
 *   `firstOnlineBooking` = the first one a client made herself
 *   (CLIENT_BOOKING_SOURCES).
 */

/**
 * Appointments a client booked herself: the public page and the receptionist
 * (both `online`), the embeddable widget, and Instagram. The panel's
 * (`staff`, `phone`, `walk_in`) and the importer's (`staff`) are the team's.
 */
export const CLIENT_BOOKING_SOURCES: AppointmentSource[] = [
  AppointmentSource.online,
  AppointmentSource.widget,
  AppointmentSource.instagram,
];

/**
 * The sources that make the «Publica tu widget o QR» checklist item pass
 * (onboarding-detector hasWidgetOrQr). The "link shared" step uses the
 * same, so the funnel and the checklist agree.
 */
export const LINK_SHARED_BOOKING_SOURCES: AppointmentSource[] = [AppointmentSource.online, AppointmentSource.widget];

/** The steps after signup, in funnel order. */
export const ACTIVATION_STEPS = ["wizardDone", "linkShared", "firstAppointment", "firstOnlineBooking", "paid"] as const;
export type ActivationStep = (typeof ACTIVATION_STEPS)[number];

/** Signup weeks in the cohort table, and days of signups in the salon list. */
export const COHORT_WEEKS = 12;
export const RECENT_DAYS = 30;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** One salon, with the moment it reached each step (null: not yet). */
export interface ActivationTenant {
  id: string;
  name: string;
  createdAt: Date;
  subscriptionStatus: string;
  lastLoginAt: Date | null;
  /** Where it came from (growth/signup-origin.ts). */
  signupSource?: string | null;
  heardFrom?: string | null;
  steps: Record<ActivationStep, Date | null>;
}

/** The raw dates the service reads for one salon. */
export interface ActivationSources {
  wizardFinishedAt: Date | null;
  /** First booking_link_shared event. */
  linkSharedEventAt: Date | null;
  /** First widget instance created. */
  firstWidgetAt: Date | null;
  /** First non-test appointment from LINK_SHARED_BOOKING_SOURCES. */
  firstLinkBookingAt: Date | null;
  /** First non-test appointment, any source. */
  firstAppointmentAt: Date | null;
  /** First non-test appointment from CLIENT_BOOKING_SOURCES. */
  firstOnlineBookingAt: Date | null;
  firstPaidAt: Date | null;
}

/** The earliest of some dates, or null when there is none. */
export function earliest(...dates: (Date | null | undefined)[]): Date | null {
  let out: Date | null = null;
  for (const d of dates) {
    if (d && (!out || d < out)) out = d;
  }
  return out;
}

/**
 * When the salon reached each step. "Link shared" is the first of: the
 * link or QR taken from Compartir (booking_link_shared), a widget, or an
 * online/widget booking, like the checklist's «Publica tu widget o QR».
 */
export function activationSteps(s: ActivationSources): Record<ActivationStep, Date | null> {
  return {
    wizardDone: s.wizardFinishedAt,
    linkShared: earliest(s.linkSharedEventAt, s.firstWidgetAt, s.firstLinkBookingAt),
    firstAppointment: s.firstAppointmentAt,
    firstOnlineBooking: s.firstOnlineBookingAt,
    paid: s.firstPaidAt,
  };
}

export interface CohortWeek {
  /** ISO week on the Madrid calendar, e.g. 2026-W49. */
  week: string;
  /** The Monday that starts it, YYYY-MM-DD. */
  firstDay: string;
  start: Date;
  /** The next Monday (exclusive). */
  end: Date;
}

/**
 * The last `count` signup weeks (Monday to Sunday, Madrid), newest first,
 * starting with the current one.
 */
export function cohortWeeks(count: number, now: Date = new Date(), timeZone: string = CONSOLE_TIME_ZONE): CohortWeek[] {
  const today = salonToday(timeZone, now);
  const dow = new Date(`${today}T00:00:00.000Z`).getUTCDay() || 7; // Monday 1 .. Sunday 7
  const monday = addDays(today, 1 - dow);
  const out: CohortWeek[] = [];
  for (let i = 0; i < count; i++) {
    const firstDay = addDays(monday, -7 * i);
    out.push({
      week: isoWeek(firstDay),
      firstDay,
      start: salonInstant(firstDay, "00:00", timeZone),
      end: salonInstant(addDays(firstDay, 7), "00:00", timeZone),
    });
  }
  return out;
}

export interface StepCount {
  count: number;
  /** Of the week's signups, as a percentage with two decimals; null without signups. */
  percent: number | null;
}

export interface CohortRow {
  week: string;
  firstDay: string;
  signups: number;
  steps: Record<ActivationStep, StepCount>;
}

/** Per signup week: how many salons signed up and how many have reached each step so far. */
export function cohortTable(tenants: ActivationTenant[], weeks: CohortWeek[]): CohortRow[] {
  return weeks.map((w) => {
    const cohort = tenants.filter((t) => t.createdAt >= w.start && t.createdAt < w.end);
    const steps = {} as Record<ActivationStep, StepCount>;
    for (const step of ACTIVATION_STEPS) {
      const count = cohort.filter((t) => t.steps[step] !== null).length;
      steps[step] = { count, percent: percentOf(count, cohort.length) };
    }
    return { week: w.week, firstDay: w.firstDay, signups: cohort.length, steps };
  });
}

export interface ChannelRow {
  /** The link's channel, else her answer at signup, else "directo". */
  channel: string;
  signups: number;
  steps: Record<ActivationStep, StepCount>;
}

/** Where the salons came from and how far each channel's got, the biggest first. */
export function channelTable(tenants: ActivationTenant[]): ChannelRow[] {
  const groups = new Map<string, ActivationTenant[]>();
  for (const t of tenants) {
    const channel = signupChannel(t);
    groups.set(channel, [...(groups.get(channel) ?? []), t]);
  }
  return [...groups.entries()]
    .map(([channel, group]) => {
      const steps = {} as Record<ActivationStep, StepCount>;
      for (const step of ACTIVATION_STEPS) {
        const count = group.filter((t) => t.steps[step] !== null).length;
        steps[step] = { count, percent: percentOf(count, group.length) };
      }
      return { channel, signups: group.length, steps };
    })
    .sort((a, b) => b.signups - a.signups || a.channel.localeCompare(b.channel));
}

/** The median of some numbers, or null when there are none. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface StepMedian {
  /** Median hours from signup to the step, one decimal; null when no salon reached it. */
  hours: number | null;
  /** How many salons reached it (the median's sample). */
  reached: number;
}

/**
 * Median time from signup to each step, over the salons given that
 * reached it. A step dated before the signup (a backfilled date) counts as 0.
 */
export function stepMedians(tenants: ActivationTenant[]): Record<ActivationStep, StepMedian> {
  const out = {} as Record<ActivationStep, StepMedian>;
  for (const step of ACTIVATION_STEPS) {
    const hours = tenants
      .filter((t) => t.steps[step] !== null)
      .map((t) => Math.max(0, ((t.steps[step] as Date).getTime() - t.createdAt.getTime()) / HOUR_MS));
    const m = median(hours);
    out[step] = { hours: m === null ? null : Math.round(m * 10) / 10, reached: hours.length };
  }
  return out;
}

export interface RecentSalon {
  id: string;
  name: string;
  createdAt: string;
  daysSinceSignup: number;
  lastLoginAt: string | null;
  subscriptionStatus: string;
  channel: string;
  /** When each step was reached (ISO), or null. */
  steps: Record<ActivationStep, string | null>;
}

/** Salons that signed up in the last `days` days, newest first. */
export function recentSalons(tenants: ActivationTenant[], now: Date = new Date(), days: number = RECENT_DAYS): RecentSalon[] {
  const since = now.getTime() - days * DAY_MS;
  return tenants
    .filter((t) => t.createdAt.getTime() >= since)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((t) => {
      const steps = {} as Record<ActivationStep, string | null>;
      for (const step of ACTIVATION_STEPS) steps[step] = t.steps[step]?.toISOString() ?? null;
      return {
        id: t.id,
        name: t.name,
        createdAt: t.createdAt.toISOString(),
        daysSinceSignup: Math.max(0, Math.floor((now.getTime() - t.createdAt.getTime()) / DAY_MS)),
        lastLoginAt: t.lastLoginAt?.toISOString() ?? null,
        subscriptionStatus: t.subscriptionStatus,
        channel: signupChannel(t),
        steps,
      };
    });
}

export interface ActivationFunnel {
  generatedAt: string;
  steps: readonly ActivationStep[];
  /** Signup weeks, newest first. */
  cohorts: CohortRow[];
  /** Over the salons that signed up in the cohort weeks. */
  medians: Record<ActivationStep, StepMedian>;
  recent: RecentSalon[];
  /** The same salons, by where they came from. */
  channels: ChannelRow[];
  /** Who asked for the kit at kiraroom.com. */
  leads?: LeadSummary;
}

/** The whole payload, from the salons that signed up since the oldest cohort week. */
export function buildActivationFunnel(tenants: ActivationTenant[], now: Date = new Date()): ActivationFunnel {
  const weeks = cohortWeeks(COHORT_WEEKS, now);
  const oldest = weeks[weeks.length - 1].start;
  const inWindow = tenants.filter((t) => t.createdAt >= oldest && t.createdAt <= now);
  return {
    generatedAt: now.toISOString(),
    steps: ACTIVATION_STEPS,
    cohorts: cohortTable(inWindow, weeks),
    medians: stepMedians(inWindow),
    recent: recentSalons(inWindow, now),
    channels: channelTable(inWindow),
  };
}

/** From when the service reads salons: the start of the oldest cohort week (it covers the last 30 days too). */
export function activationWindowStart(now: Date = new Date()): Date {
  const weeks = cohortWeeks(COHORT_WEEKS, now);
  const oldest = weeks[weeks.length - 1].start;
  const recent = new Date(now.getTime() - RECENT_DAYS * DAY_MS);
  return oldest < recent ? oldest : recent;
}
