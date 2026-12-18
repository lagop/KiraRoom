/**
 * Meta errors that are about the salon's WhatsApp account or the campaign's
 * template, not about one client: an expired token, a payment problem, a
 * paused template, a restricted number. Every remaining message would fail
 * the same way, so the campaign is paused (with the reason in Spanish) and
 * the clients not yet reached stay pending, to be sent once the salon fixes
 * the cause and presses "Reanudar". Before, each of these was recorded as a
 * failure of that client, the batch went on, and the whole audience ended
 * up failed under a card that said "Enviada".
 *
 * Codes from Meta's Cloud API error reference.
 */
import { clientText as t } from "../../translations/client-texts";

export const DISCONNECTED_REASON = t("whatsapp.reason.disconnected");
export const TOKEN_EXPIRED_REASON = t("whatsapp.reason.tokenExpired");
export const NOT_REGISTERED_REASON = t("whatsapp.reason.numberNotRegistered");

const AUTH = new Set([
  0, // AuthException
  10, // permission denied
  102, // API session
  190, // access token expired or invalid
  131005, // access denied
]);
const PAYMENT = new Set([131042]); // business eligibility: payment issue
const RESTRICTED = new Set([
  368, // temporarily blocked for policy violations
  131031, // business account locked
  131048, // spam rate limit: number restricted
]);
// The number is not registered with the Cloud API: nothing to do with a
// block, the salon registers it with a PIN in Ajustes → WhatsApp.
const NOT_REGISTERED = new Set([
  131045, // phone number registration error (certificate)
  133010, // phone number not registered
]);

function codeOf(reason: string | number | null | undefined): number | null {
  if (typeof reason === "number") return Number.isFinite(reason) ? reason : null;
  const match = /^meta_(\d+)$/.exec(reason ?? "");
  return match ? Number(match[1]) : null;
}

/**
 * Why a campaign must pause, in Spanish, for a send result's reason
 * ("meta_190", "not_connected"...) or a Meta error code; null when the
 * error is about that one client (wrong number, not on WhatsApp...).
 */
export function accountLevelReason(reason: string | number | null | undefined): string | null {
  if (reason === "not_connected") return DISCONNECTED_REASON;
  const code = codeOf(reason);
  if (code === null) return null;
  if (AUTH.has(code) || (code >= 200 && code <= 299)) return TOKEN_EXPIRED_REASON;
  if (PAYMENT.has(code)) {
    return t("whatsapp.reason.paymentProblem");
  }
  if (code === 132015) {
    return t("whatsapp.reason.templatePaused");
  }
  if (code === 132016) {
    return t("whatsapp.reason.templateDisabled");
  }
  if (code === 132001) {
    return t("whatsapp.reason.templateGone");
  }
  if (NOT_REGISTERED.has(code)) return NOT_REGISTERED_REASON;
  if (RESTRICTED.has(code)) {
    return t("whatsapp.reason.numberRestricted");
  }
  return null;
}
