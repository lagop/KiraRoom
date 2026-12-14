/**
 * The red banner across the dashboard during the margin after the trial
 * (TRIAL_GRACE_DAYS, @kira/shared): the trial is over, the salon still works
 * as in the trial until the margin ends, then it goes read-only. Not
 * dismissable. The owner gets the button to Facturación; an admin is asked
 * to tell the salon's management (Facturación is the owner's only); staff
 * see nothing.
 *
 * Dates on the salon's calendar, in Spanish. No React and no Next imports,
 * so lib/trial-grace.spec.ts can run it.
 */
import { inTrialGrace, trialAccessUntil } from "@kira/shared";
import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");

const FALLBACK_ZONE = "Europe/Madrid";

export interface TrialGraceInput {
  role: string | null | undefined;
  /** The status comes from the server (not only from the token). */
  confirmed: boolean;
  subscriptionStatus: string;
  trialEnd: string | null;
  /** A paid plan was already chosen: nothing to warn about. */
  subscribed: boolean;
  timezone: string | null;
  now: Date;
}

export interface TrialGraceNotice {
  text: string;
  /** The button to Facturación; null for an admin (only the owner can choose a plan). */
  cta: string | null;
}

/** "10 de diciembre" on the salon's calendar (Madrid when unknown or invalid). */
export function salonDayEs(instant: Date, timeZone: string | null | undefined, t: Translate = es): string {
  const format = (zone: string) =>
    instant.toLocaleDateString(t("libTexts.locale"), { day: "numeric", month: "long", timeZone: zone });
  try {
    return format(timeZone || FALLBACK_ZONE);
  } catch {
    return format(FALLBACK_ZONE);
  }
}

/** "13 de diciembre a las 15:32" on the salon's calendar (Madrid when unknown or invalid). */
export function salonDayTimeEs(instant: Date, timeZone: string | null | undefined, t: Translate = es): string {
  const format = (zone: string) =>
    t("libTexts.trialGrace.dayAtTime", {
      day: salonDayEs(instant, zone, t),
      time: instant.toLocaleTimeString(t("libTexts.locale"), { hour: "2-digit", minute: "2-digit", timeZone: zone }),
    });
  try {
    return format(timeZone || FALLBACK_ZONE);
  } catch {
    return format(FALLBACK_ZONE);
  }
}

/** Who sees the banner: the owner (and KiraRoom's support, as the owner) with the button, admins without it. */
function audience(role: string | null | undefined): "owner" | "admin" | null {
  if (role === "owner" || role === "saas_owner") return "owner";
  if (role === "admin") return "admin";
  return null;
}

/** The banner, or null when the salon is not in the margin (or the viewer is staff). */
export function trialGraceNotice(input: TrialGraceInput, t: Translate = es): TrialGraceNotice | null {
  const who = audience(input.role);
  if (!who) return null;
  // Before the server answers, the status is the token's fallback: no flash.
  if (!input.confirmed || input.subscribed) return null;
  if (!inTrialGrace(input.subscriptionStatus, input.trialEnd, input.now)) return null;
  const until = trialAccessUntil(input.trialEnd);
  if (!input.trialEnd || !until) return null;

  const ended = salonDayEs(new Date(input.trialEnd), input.timezone, t);
  const deadline = salonDayTimeEs(until, input.timezone, t);
  if (who === "owner") {
    return {
      text: t("libTexts.trialGrace.owner", { ended, deadline }),
      cta: t("libTexts.trialGrace.choosePlan"),
    };
  }
  return {
    text: t("libTexts.trialGrace.admin", { ended, deadline }),
    cta: null,
  };
}
