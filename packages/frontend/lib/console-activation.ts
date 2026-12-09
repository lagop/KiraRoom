/**
 * «Activación» in the platform console: the shape of GET /platform/activation
 * (backend saas/activation-funnel.ts, which explains each step) and how the
 * page writes its figures.
 */
export const ACTIVATION_STEPS = ["wizardDone", "linkShared", "firstAppointment", "firstOnlineBooking", "paid"] as const;
export type ActivationStep = (typeof ACTIVATION_STEPS)[number];

export interface StepCount {
  count: number;
  percent: number | null;
}

export interface ActivationCohort {
  week: string;
  /** Monday of the signup week, YYYY-MM-DD. */
  firstDay: string;
  signups: number;
  steps: Record<ActivationStep, StepCount>;
}

export interface ActivationMedian {
  hours: number | null;
  reached: number;
}

export interface ActivationRecentSalon {
  id: string;
  name: string;
  createdAt: string;
  daysSinceSignup: number;
  lastLoginAt: string | null;
  subscriptionStatus: string;
  steps: Record<ActivationStep, string | null>;
}

export interface ActivationFunnel {
  generatedAt: string;
  steps: ActivationStep[];
  cohorts: ActivationCohort[];
  medians: Record<ActivationStep, ActivationMedian>;
  recent: ActivationRecentSalon[];
}

const decimal = (n: number) => (Math.round(n * 10) / 10).toString().replace(".", ",");

/**
 * Time from signup: minutes under an hour, hours under two days, then days
 * with one decimal. A dash when no salon reached the step.
 */
export function formatSinceSignup(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return "—";
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${decimal(hours)} h`;
  return `${decimal(hours / 24)} días`;
}

/** "3 · 60 %"; just the count when the week had no signups. */
export function formatStepCount(step: StepCount): string {
  if (step.percent === null) return String(step.count);
  return `${step.count} · ${Math.round(step.percent)} %`;
}

/** "7 dic" for the week starting on that Monday (a calendar day, no time zone shift). */
export function weekLabel(firstDay: string): string {
  return new Date(`${firstDay}T12:00:00.000Z`).toLocaleDateString("es-ES", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
  });
}

/** How many of the recent salons reached each step. */
export function recentTotals(recent: ActivationRecentSalon[]): Record<ActivationStep, number> {
  const out = {} as Record<ActivationStep, number>;
  for (const step of ACTIVATION_STEPS) out[step] = recent.filter((r) => r.steps[step] !== null).length;
  return out;
}
