/**
 * What the dashboard says while a salon is read-only (trial ended without a
 * plan, subscription cancelled or suspended), or null when it says nothing.
 * Pure, so the rule is tested without React: see ReadOnlyBanner.
 */
import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");
export interface ReadOnlyNotice {
  title: string;
  body: string;
  /** The button to Facturación; null for whoever cannot pay (only the owner can). */
  cta: string | null;
}

/** Who can choose a plan or fix the payment: Facturación is the owner's only. */
export function canManageBilling(role: string | null | undefined): boolean {
  return role === "owner" || role === "saas_owner";
}

export function readOnlyNotice(
  ctx: {
    confirmed: boolean;
    subscriptionStatus: string;
    readOnlyUntil: string | null;
    /** Defaults to true. Admins and staff are told to ask the owner instead. */
    canManageBilling?: boolean;
    /** Its trial ended and it never had a plan. */
    neverContracted?: boolean;
    /** The salon's: the day is the one its emails say. */
    timezone?: string | null;
  },
  t: Translate = es,
): ReadOnlyNotice | null {
  // Before the server answers, the status is the token's fallback
  // ("cancelled"): a paying salon must never see the notice flash.
  if (!ctx.confirmed) return null;
  const status = ctx.subscriptionStatus;
  if (status !== "cancelled" && status !== "suspended") return null;

  const suspended = status === "suspended";
  const until = ctx.readOnlyUntil
    ? new Date(ctx.readOnlyUntil).toLocaleDateString(t("libTexts.locale"), {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: ctx.timezone || undefined,
      })
    : null;

  const k = (key: string, params?: Record<string, unknown>) => t(`libTexts.readOnlyNotice.${key}`, params);
  const owner = ctx.canManageBilling ?? true;
  return {
    title: suspended ? k("suspendedTitle") : ctx.neverContracted ? k("trialOverTitle") : k("readOnlyTitle"),
    body:
      k("body") +
      // The same period as the terms and the emails (audit 7 D7).
      (until ? " " + k("exportUntil", { date: until }) : "") +
      (owner ? "" : " " + (suspended ? k("askPayment") : k("askPlan"))),
    cta: owner ? (suspended ? k("updatePayment") : k("choosePlan")) : null,
  };
}
