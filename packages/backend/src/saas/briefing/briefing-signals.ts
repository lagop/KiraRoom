import { trialAccessUntil } from "@kira/shared";
import type { ActivationStep } from "../activation-funnel";

/**
 * The daily briefing's rules: which salons need the platform owner today,
 * why, and in what order. Pure, so they can be tested without a database;
 * the queries are in OwnerBriefingDataService.
 *
 * The rules are code on purpose. The model only picks among what they find
 * and words it: it cannot invent a salon, a date or a figure that matters.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** A trial that ends within this many days, with no plan chosen, is a signal. */
export const TRIAL_ENDING_DAYS = 3;
/** Days since signup without a first appointment before a trial counts as stuck. */
export const STUCK_AFTER_DAYS = 3;
/** Days without a login nor a new appointment before a paying salon is at risk. */
export const QUIET_DAYS = 14;
/** A support case nobody has opened for this long is a signal. */
export const SUPPORT_WAITING_HOURS = 24;
/** The same salon is not proposed again for the same reason for this many days. */
export const COOLDOWN_DAYS = 3;

export type SignalKind =
  | "payment_failed"
  | "support_waiting"
  | "trial_grace"
  | "trial_ending"
  | "cancel_scheduled"
  | "quiet_paying"
  | "stuck";

/** Most urgent first. */
const WEIGHT: Record<SignalKind, number> = {
  payment_failed: 100,
  support_waiting: 95,
  trial_grace: 90,
  trial_ending: 80,
  cancel_scheduled: 75,
  quiet_paying: 70,
  stuck: 60,
};

/** One salon as the rules read it. */
export interface BriefingSalon {
  id: string;
  name: string;
  createdAt: Date;
  subscriptionStatus: string;
  hasSubscription: boolean;
  trialEnd: Date | null;
  paymentFailedAt: Date | null;
  gracePeriodEndsAt: Date | null;
  subscriptionCancelAt: Date | null;
  lastLoginAt: Date | null;
  /** Non-test appointments created in the last QUIET_DAYS days. */
  recentAppointments: number;
  steps: Record<ActivationStep, Date | null>;
  /** Support cases nobody has opened yet, past SUPPORT_WAITING_HOURS. */
  supportWaiting: number;
}

export interface BriefingSignal {
  salonId: string;
  salonName: string;
  kind: SignalKind;
  weight: number;
  /** Numbers and dates only: what the model may know about the salon. */
  facts: Record<string, string | number | boolean | null>;
}

const daysBetween = (from: Date, to: Date) => Math.floor((to.getTime() - from.getTime()) / DAY_MS);
/** Whole days left until `to`, rounded up: "ends in 1 day" for anything under 24 hours. */
const daysUntil = (now: Date, to: Date) => Math.max(0, Math.ceil((to.getTime() - now.getTime()) / DAY_MS));

/** What the salon has not done yet, in the order it should. */
export function nextMissingStep(steps: Record<ActivationStep, Date | null>): ActivationStep | null {
  const order: ActivationStep[] = ["wizardDone", "firstAppointment", "linkShared", "firstOnlineBooking"];
  return order.find((s) => !steps[s]) ?? null;
}

/** The most urgent reason to look at this salon today, or null. */
export function signalFor(t: BriefingSalon, now: Date): BriefingSignal | null {
  const usage = {
    diasDesdeAlta: daysBetween(t.createdAt, now),
    citasUltimos14Dias: t.recentAppointments,
    diasSinEntrar: t.lastLoginAt ? daysBetween(t.lastLoginAt, now) : null,
    haRecibidoReservaOnline: !!t.steps.firstOnlineBooking,
  };
  const make = (kind: SignalKind, facts: BriefingSignal["facts"], bonus = 0): BriefingSignal => ({
    salonId: t.id,
    salonName: t.name,
    kind,
    weight: WEIGHT[kind] + bonus,
    facts: { ...facts, ...usage },
  });
  // Between two trials ending the same day, the one that uses KiraRoom first.
  const engaged = Math.min(4, t.recentAppointments / 5);

  if (t.subscriptionStatus === "past_due") {
    return make("payment_failed", {
      diasDesdeElFallo: t.paymentFailedAt ? daysBetween(t.paymentFailedAt, now) : null,
      diasHastaLaSuspension: t.gracePeriodEndsAt ? daysUntil(now, t.gracePeriodEndsAt) : null,
    });
  }
  if (t.supportWaiting > 0) return make("support_waiting", { casosSinAbrir: t.supportWaiting });

  if (t.subscriptionStatus === "trialing" && !t.hasSubscription) {
    const until = trialAccessUntil(t.trialEnd);
    if (t.trialEnd && until && t.trialEnd <= now && now < until) {
      return make("trial_grace", { diasHastaModoLectura: daysUntil(now, until) }, engaged);
    }
    if (t.trialEnd && t.trialEnd > now && t.trialEnd.getTime() - now.getTime() <= TRIAL_ENDING_DAYS * DAY_MS) {
      return make("trial_ending", { diasHastaFinDePrueba: daysUntil(now, t.trialEnd) }, engaged);
    }
    if (t.trialEnd && t.trialEnd > now && !t.steps.firstAppointment && usage.diasDesdeAlta >= STUCK_AFTER_DAYS) {
      return make("stuck", { diasHastaFinDePrueba: daysUntil(now, t.trialEnd), pasoPendiente: nextMissingStep(t.steps) });
    }
    return null;
  }

  if (t.subscriptionStatus === "active" && t.hasSubscription) {
    if (t.subscriptionCancelAt && t.subscriptionCancelAt > now) {
      return make("cancel_scheduled", { diasHastaLaBaja: daysUntil(now, t.subscriptionCancelAt) });
    }
    // The installed app keeps a session for weeks, so the login date alone
    // would accuse a salon that works in it every day.
    const quietSince = new Date(now.getTime() - QUIET_DAYS * DAY_MS);
    if (t.createdAt < quietSince && t.recentAppointments === 0 && (!t.lastLoginAt || t.lastLoginAt < quietSince)) {
      return make("quiet_paying", {});
    }
  }
  return null;
}

/** Every signal of the day, most urgent first; at most one per salon. */
export function briefingSignals(salons: BriefingSalon[], now: Date): BriefingSignal[] {
  return salons
    .map((t) => signalFor(t, now))
    .filter((s): s is BriefingSignal => s !== null)
    .sort((a, b) => b.weight - a.weight || a.salonName.localeCompare(b.salonName, "es"));
}

/** How a proposal is remembered between days: ids only. */
export const proposalKey = (s: Pick<BriefingSignal, "salonId" | "kind">) => `${s.salonId}:${s.kind}`;

/** The signals not proposed in the last COOLDOWN_DAYS days. */
export function freshSignals(signals: BriefingSignal[], proposedLately: ReadonlySet<string>): BriefingSignal[] {
  return signals.filter((s) => !proposedLately.has(proposalKey(s)));
}
