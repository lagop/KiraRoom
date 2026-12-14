/**
 * Review texts and rules the panel, the client's review page and the
 * salon's site share. Pure, tested in reviews.spec.ts. The backend has the
 * same rules (backend/src/reviews/review-rules.ts) and decides; these are
 * what people read.
 */

import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");

const REASON_KEYS = ["offensive", "personal_data", "off_topic", "spam"];

/** The only reasons a review can be rejected or hidden for (backend REVIEW_REJECTION_REASONS), in a language. */
export function rejectionReasons(t: Translate = es): ReadonlyArray<{ key: string; label: string }> {
  return REASON_KEYS.map((key) => ({ key, label: t(`libTexts.reviews.reasons.${key}`) }));
}

/** In Spanish; rejectionReasons(t) for the salon's language. */
export const REJECTION_REASONS: ReadonlyArray<{ key: string; label: string }> = rejectionReasons();

export const LEGACY_REJECTION_REASON = "legacy_unspecified";

/** The box on the review page, unticked (backend PUBLISH_CONSENT_TEXT). */
export const PUBLISH_CONSENT_TEXT = "Pueden mostrar mi opinión en su web con mi nombre e inicial";

/** What the salon's site says about how reviews are handled. */
export function publicReviewRules(
  reasons?: ReadonlyArray<string>,
  t: Translate = es,
): {
  summary: string;
  reasons: string[];
} {
  return {
    summary: t("libTexts.reviews.publicRules"),
    reasons: [...(reasons ?? rejectionReasons(t).map((r) => r.label))],
  };
}

/** "por WhatsApp o por email" once the salon's WhatsApp review template is approved, else "por email". */
function channelWords(whatsapp: string | null | undefined, t: Translate): string {
  return whatsapp === "APPROVED" ? t("libTexts.reviews.byWhatsAppOrEmail") : t("libTexts.reviews.byEmail");
}

/**
 * The reviews page headline. "After every appointment" only when the
 * requests are really going out: the add-on is active and switched on.
 * WhatsApp only once Meta approved the salon's review template.
 */
export function requestsHeadline(
  s: { addOnActive: boolean; autoRequestsEnabled: boolean; channels?: { whatsapp?: string | null } } | null,
  t: Translate = es,
): string {
  const by = channelWords(s?.channels?.whatsapp, t);
  if (s?.addOnActive && s.autoRequestsEnabled) return t("libTexts.reviews.headlineOn", { by });
  if (s?.addOnActive) return t("libTexts.reviews.headlineOff", { by });
  return t("libTexts.reviews.headlineNoAddOn");
}

/** The WhatsApp channel of the review requests, as the settings show it. */
export interface WhatsAppChannelView {
  label: string;
  tone: "gray" | "amber" | "green" | "red";
  detail: string;
  /** "Enviar plantilla a Meta" is offered. */
  canSubmit: boolean;
  /** "Conectar WhatsApp" is offered. */
  needsConnection: boolean;
}

/**
 * What the Reseñas settings say about WhatsApp, from the review template's
 * state (backend ReviewsService.getSettings channels.whatsapp). Until Meta
 * approves the template, every request goes by email. null for a server
 * that does not report it.
 */
export function whatsappChannelView(status: string | null | undefined, t: Translate = es): WhatsAppChannelView | null {
  if (!status) return null;
  const meanwhile = t("libTexts.reviews.meanwhile");
  const who = t("libTexts.reviews.who");
  switch (status) {
    case "not_connected":
      return {
        label: t("libTexts.reviews.wa.notConnected"),
        tone: "gray",
        detail: t("libTexts.reviews.wa.notConnectedDetail", { who, meanwhile }),
        canSubmit: false,
        needsConnection: true,
      };
    case "NOT_SUBMITTED":
      return {
        label: t("libTexts.reviews.wa.notSubmitted"),
        tone: "gray",
        detail: t("libTexts.reviews.wa.notSubmittedDetail", { who, meanwhile }),
        canSubmit: true,
        needsConnection: false,
      };
    case "PENDING":
    case "IN_APPEAL":
      return {
        label: t("libTexts.reviews.wa.pending"),
        tone: "amber",
        detail: t("libTexts.reviews.wa.pendingDetail", { meanwhile }),
        canSubmit: false,
        needsConnection: false,
      };
    case "APPROVED":
      return {
        label: t("libTexts.reviews.wa.approved"),
        tone: "green",
        detail: t("libTexts.reviews.wa.approvedDetail", { who }),
        canSubmit: false,
        needsConnection: false,
      };
    case "REJECTED":
      return {
        label: t("libTexts.reviews.wa.rejected"),
        tone: "red",
        detail: t("libTexts.reviews.wa.rejectedDetail"),
        canSubmit: false,
        needsConnection: false,
      };
    case "PAUSED":
    case "DISABLED":
      return {
        label: status === "PAUSED" ? t("libTexts.reviews.wa.paused") : t("libTexts.reviews.wa.disabled"),
        tone: "amber",
        detail:
          status === "PAUSED"
            ? t("libTexts.reviews.wa.pausedDetail", { meanwhile })
            : t("libTexts.reviews.wa.disabledDetail", { meanwhile }),
        canSubmit: false,
        needsConnection: false,
      };
    case "unknown":
      return {
        label: t("libTexts.reviews.wa.unknown"),
        tone: "gray",
        detail: t("libTexts.reviews.wa.unknownDetail"),
        canSubmit: false,
        needsConnection: false,
      };
    default:
      return {
        label: t("libTexts.reviews.wa.other", { status }),
        tone: "amber",
        detail: meanwhile,
        canSubmit: false,
        needsConnection: false,
      };
  }
}

/** How a review shows on the salon's site, for the panel. */
export function publicVisibilityNote(r: { status: string; publishConsent?: string | null }, t: Translate = es): string | null {
  if (r.status === "pending") return null;
  if (r.publishConsent === "anonymised") return t("libTexts.reviews.anonymised");
  if (r.publishConsent === "declined") return t("libTexts.reviews.declined");
  if (r.status === "rejected") return t("libTexts.reviews.notShown");
  return null;
}

/** "Rechazada por Lucía Pérez el 3 nov. 2026: Datos personales". */
export function moderationLine(
  r: {
    status: string;
    moderationReason?: string | null;
    moderationReasonLabel?: string | null;
    moderatedByName?: string | null;
    moderatedAt?: string | null;
  },
  t: Translate = es,
): string | null {
  if (r.status === "rejected" && r.moderationReason === LEGACY_REJECTION_REASON) {
    return t("libTexts.reviews.legacyRejected");
  }
  if (r.status !== "rejected" && r.status !== "published") return null;
  if (!r.moderatedAt) return null;
  const when = new Date(r.moderatedAt).toLocaleDateString(t("libTexts.locale"), {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const who = r.moderatedByName
    ? t("libTexts.reviews.byName", { name: r.moderatedByName })
    : r.status === "published"
      ? t("libTexts.reviews.automatically")
      : "";
  if (r.status === "published") return t("libTexts.reviews.approvedLine", { who, when });
  const label = r.moderationReasonLabel ?? rejectionReasons(t).find((x) => x.key === r.moderationReason)?.label ?? "";
  return t("libTexts.reviews.rejectedLine", { who, when }) + (label ? `: ${label}` : "");
}
