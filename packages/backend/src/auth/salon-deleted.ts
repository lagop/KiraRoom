import { clientText as t } from "../translations/client-texts";

/**
 * What the team of a salon deleted from the platform console reads when it
 * tries to sign in or its session is refused (audit 7 N7).
 */
export const SALON_DELETED_MESSAGE = t("auth.error.salonDeleted");

/**
 * A salon blocked from the console (audit 8 D4, abuse). Neutral on purpose:
 * it does not say why, nor that it was blocked.
 */
export const SALON_BLOCKED_MESSAGE = t("auth.error.salonBlocked");
