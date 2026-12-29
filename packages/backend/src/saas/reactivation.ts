import { normalizePlan, type PlanId } from "@kira/shared";
import { DAY_MS } from "./retention/salon-retention";

/**
 * "Reactivar" from the console (owner's decision, 2026-12-29): the way back
 * from "Suspender", while the salon is in its 30 days of read-only.
 *
 * - It was on trial: the trial goes on with the days it had left.
 * - It had a courtesy: the same, until its own days run out.
 * - It was paying: Stripe cancelled the charge and that cannot be undone, so
 *   it gets REACTIVATION_MARGIN_DAYS to contract again, as a courtesy on its
 *   plan (CourtesyScheduler warns 3 days before and ends it).
 *
 * A salon that left by itself, or whose trial ended, has nothing to give
 * back: that is "Cortesía".
 */
export const REACTIVATION_MARGIN_DAYS = 7;

export type ReactivationKind = "trial" | "courtesy" | "margin";

export interface Reactivation {
  kind: ReactivationKind;
  plan: PlanId;
  until: Date;
  /** It had contracted a plan during its trial, and that was cancelled too. */
  contractAgain?: true;
}

export interface SuspendRestore {
  at: string;
  status: string;
  plan: string | null;
  trialEnd: string | null;
  courtesyUntil: string | null;
  courtesyPlan: string | null;
  contracted?: boolean;
}

/** What "Suspender" keeps of the salon as it was. */
export function suspendRestoreOf(
  t: {
    subscriptionStatus: string;
    plan: string | null;
    trialEnd: Date | null;
    courtesyUntil: Date | null;
    courtesyPlan: string | null;
    stripeSubscriptionId: string | null;
  },
  at: Date,
): SuspendRestore {
  return {
    at: at.toISOString(),
    status: t.subscriptionStatus,
    plan: t.plan,
    trialEnd: t.trialEnd?.toISOString() ?? null,
    courtesyUntil: t.courtesyUntil?.toISOString() ?? null,
    courtesyPlan: t.courtesyPlan,
    contracted: !!t.stripeSubscriptionId,
  };
}

export interface ReactivationCandidate {
  subscriptionStatus?: string;
  plan?: string | null;
  cancelledAt?: Date | null;
  readOnlyUntil?: Date | null;
  blockedAt?: Date | null;
  deletedAt?: Date | null;
  anonymizedAt?: Date | null;
  suspendRestore?: unknown;
}

const time = (v: unknown): number | null => {
  const n = typeof v === "string" ? new Date(v).getTime() : NaN;
  return Number.isNaN(n) ? null : n;
};

/** What "Reactivar" would give this salon now, or null when it is not offered. */
export function reactivationOf(t: ReactivationCandidate, now: Date = new Date()): Reactivation | null {
  const kept = t.suspendRestore as Partial<SuspendRestore> | null | undefined;
  if (!kept || typeof kept !== "object") return null;
  if (t.subscriptionStatus !== "cancelled" || t.blockedAt || t.deletedAt || t.anonymizedAt) return null;
  const at = time(kept.at);
  if (at === null || at !== t.cancelledAt?.getTime()) return null;
  if (!t.readOnlyUntil || t.readOnlyUntil.getTime() <= now.getTime()) return null;

  const plan = normalizePlan(kept.plan ?? t.plan);
  const left = (end: unknown) => {
    const ends = time(end);
    return ends !== null && ends > at ? new Date(now.getTime() + (ends - at)) : null;
  };
  const trial = kept.status === "trialing" ? left(kept.trialEnd) : null;
  if (trial) return { kind: "trial", plan, until: trial, ...(kept.contracted ? { contractAgain: true as const } : {}) };
  const courtesy = left(kept.courtesyUntil);
  if (courtesy) return { kind: "courtesy", plan: kept.courtesyPlan ? normalizePlan(kept.courtesyPlan) : plan, until: courtesy };
  return { kind: "margin", plan, until: new Date(now.getTime() + REACTIVATION_MARGIN_DAYS * DAY_MS) };
}
