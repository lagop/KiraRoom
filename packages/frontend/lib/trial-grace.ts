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
export function salonDayEs(instant: Date, timeZone: string | null | undefined): string {
  const format = (zone: string) => instant.toLocaleDateString("es-ES", { day: "numeric", month: "long", timeZone: zone });
  try {
    return format(timeZone || FALLBACK_ZONE);
  } catch {
    return format(FALLBACK_ZONE);
  }
}

/** "13 de diciembre a las 15:32" on the salon's calendar (Madrid when unknown or invalid). */
export function salonDayTimeEs(instant: Date, timeZone: string | null | undefined): string {
  const format = (zone: string) =>
    `${salonDayEs(instant, zone)} a las ${instant.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: zone })}`;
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
export function trialGraceNotice(input: TrialGraceInput): TrialGraceNotice | null {
  const who = audience(input.role);
  if (!who) return null;
  // Before the server answers, the status is the token's fallback: no flash.
  if (!input.confirmed || input.subscribed) return null;
  if (!inTrialGrace(input.subscriptionStatus, input.trialEnd, input.now)) return null;
  const until = trialAccessUntil(input.trialEnd);
  if (!input.trialEnd || !until) return null;

  const ended = salonDayEs(new Date(input.trialEnd), input.timezone);
  const deadline = salonDayTimeEs(until, input.timezone);
  if (who === "owner") {
    return {
      text:
        `Tu prueba terminó el ${ended}. Elige un plan antes del ${deadline} para seguir sin cortes: ` +
        "después tu cuenta pasará a modo lectura y tu página dejará de aceptar reservas.",
      cta: "Elegir plan",
    };
  }
  return {
    text:
      `La prueba del salón terminó el ${ended}. Hay que elegir un plan antes del ${deadline} para seguir sin cortes: ` +
      "después la cuenta pasará a modo lectura y la página dejará de aceptar reservas. " +
      "Pide a la dirección del salón que elija un plan.",
    cta: null,
  };
}
