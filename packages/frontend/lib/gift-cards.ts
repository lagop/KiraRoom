/**
 * Gift cards ("Tarjetas regalo") as the panel shows them.
 *
 * The server sends each card's `status` (spent and expired are derived from
 * the balance and the expiry, not stored) and `expiresOn`, the salon
 * calendar day the card is valid until.
 */
import {
  PLAN_LABELS_ES,
  PLAN_PRICES,
  minPlanFor,
} from "@kira/shared";
import { translatorFor, type Translate } from "./translate";
import { formatMoneyCents, type MoneyFormat } from "./money-format";
import { DEFAULT_LOCALE } from "./date-format";

const es = translatorFor("es");

export type GiftCardStatus = "active" | "inactive" | "expired" | "spent";

/** The statuses' names in a language (libTexts.giftCards.status). */
export function giftCardStatusLabels(t: Translate = es): Record<GiftCardStatus, string> {
  return {
    active: t("libTexts.giftCards.status.active"),
    inactive: t("libTexts.giftCards.status.inactive"),
    expired: t("libTexts.giftCards.status.expired"),
    spent: t("libTexts.giftCards.status.spent"),
  };
}

/** In Spanish; giftCardStatusLabels(t) for the salon's language. */
export const GIFT_CARD_STATUS_LABEL: Record<GiftCardStatus, string> = giftCardStatusLabels();

/** The movements' names in a language (libTexts.giftCards.movement). */
export function giftCardMovementLabels(t: Translate = es): Record<string, string> {
  return {
    created: t("libTexts.giftCards.movement.created"),
    applied: t("libTexts.giftCards.movement.applied"),
    refunded: t("libTexts.giftCards.movement.refunded"),
    expired: t("libTexts.giftCards.movement.expired"),
  };
}

/** In Spanish; giftCardMovementLabels(t) for the salon's language. */
export const GIFT_CARD_MOVEMENT_LABEL: Record<string, string> = giftCardMovementLabels();

/** How long a card is valid when the salon does not change it (as the server). */
export const DEFAULT_GIFT_CARD_VALIDITY_YEARS = 2;

/** A card's status, from the server's or worked out the same way for an older response. */
export function giftCardStatusOf(
  card: {
    status?: GiftCardStatus;
    isActive: boolean;
    currentBalance: number;
    expiresAt: string | null;
  },
  now: Date = new Date(),
): GiftCardStatus {
  if (card.status) return card.status;
  if (card.currentBalance <= 0) return "spent";
  if (card.expiresAt && new Date(card.expiresAt).getTime() < now.getTime()) return "expired";
  if (!card.isActive) return "inactive";
  return "active";
}

/** Only a working card can be switched off: the button is hidden on the rest. */
export function canDeactivate(status: GiftCardStatus): boolean {
  return status === "active";
}

/** A card the salon switched off with money left: it can be switched on again. */
export function canReactivate(status: GiftCardStatus): boolean {
  return status === "inactive";
}

function isoDay(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Today on this device, "YYYY-MM-DD" (the date input's `min`). */
export function todayDay(now: Date = new Date()): string {
  return isoDay(now);
}

/** The expiry the create form starts with: today plus the default validity. */
export function defaultGiftCardExpiry(now: Date = new Date()): string {
  return isoDay(
    new Date(now.getFullYear() + DEFAULT_GIFT_CARD_VALIDITY_YEARS, now.getMonth(), now.getDate()),
  );
}

/** "2026-12-31" -> "31/12/2026" in Spain; in the salon's order with its `locale`. */
export function formatDay(day: string | null | undefined, locale: string = DEFAULT_LOCALE): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? "");
  if (!m) return "—";
  // A calendar day: read and written in UTC, never the day before.
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toLocaleDateString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** 2550 -> "25,50 €", in the salon's currency and locale when given. */
export function formatCents(cents: number, format: MoneyFormat = {}): string {
  return formatMoneyCents(cents ?? 0, format);
}

/** "Incluidas desde el plan Pro (79 €/mes)", from the shared plan catalogue. */
export function giftCardsPlanNote(t: Translate = es): string {
  const plan = minPlanFor("gift_cards");
  if (!plan) return t("libTexts.giftCards.addOn");
  return t("libTexts.giftCards.includedFrom", { plan: PLAN_LABELS_ES[plan], price: PLAN_PRICES[plan] });
}

/** What the panel says after creating a card, about the email. */
export function createdEmailNote(
  emailSent: boolean | null | undefined,
  email?: string,
  t: Translate = es,
): string | undefined {
  if (emailSent === true) return t("libTexts.giftCards.emailed", { email });
  if (emailSent === false) {
    return t("libTexts.giftCards.emailFailed");
  }
  return undefined;
}
