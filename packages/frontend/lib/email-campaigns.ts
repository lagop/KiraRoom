import type { CampaignExclusionReason, CampaignStatus, EmailCampaign, EmailMarketingQuota } from "./api";
import { salonInstant } from "../components/Calendar/salon-time";
import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");

/**
 * What the email campaigns page shows and allows. Kept apart from the page
 * so the rules are tested (email-campaigns.spec.ts): a re-engagement
 * campaign never offers a one-shot send, a sent campaign is archived (never
 * deleted), a scheduled one can be taken back to draft, and the schedule is
 * the salon's clock, not the browser's.
 */

const CAMPAIGN_STATUSES: CampaignStatus[] = ["draft", "active", "scheduled", "sending", "sent", "cancelled", "failed"];

/** The status names in a language (libTexts.emailCampaigns.status). */
export function campaignStatusLabels(t: Translate = es): Record<CampaignStatus, string> {
  return Object.fromEntries(CAMPAIGN_STATUSES.map((s) => [s, t(`libTexts.emailCampaigns.status.${s}`)])) as Record<
    CampaignStatus,
    string
  >;
}

/** In Spanish; campaignStatusLabels(t) for the salon's language. */
export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = campaignStatusLabels();

export function campaignStatusLabel(status: string, t: Translate = es): string {
  return campaignStatusLabels(t)[status as CampaignStatus] ?? status;
}

/** Paused at the month's marketing email cap: still sending, the rest pending. */
export function isCapPaused(c: Pick<EmailCampaign, "status"> & Partial<Pick<EmailCampaign, "capPausedAt">>): boolean {
  return !!c.capPausedAt && (c.status === "sending" || c.status === "active");
}

/** The card's label: "En pausa" while stopped at the cap, else the status's. */
export function campaignCardLabel(
  c: Pick<EmailCampaign, "status"> & Partial<Pick<EmailCampaign, "capPausedAt">>,
  t: Translate = es,
): string {
  return isCapPaused(c) ? t("libTexts.emailCampaigns.paused") : campaignStatusLabel(c.status, t);
}

/** 2000 -> "2.000" (es-ES leaves four digits ungrouped). */
export function formatCount(n: number): string {
  return String(Math.max(0, Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** "2026-12-01" -> "1 de diciembre". */
export function spanishDay(day: string, t: Translate = es): string {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? day
    : d.toLocaleDateString(t("libTexts.locale"), { day: "numeric", month: "long", timeZone: "UTC" });
}

/** "noviembre", the month of a "YYYY-MM". */
export function monthName(month: string, t: Translate = es): string {
  const d = new Date(`${month}-01T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? month : d.toLocaleDateString(t("libTexts.locale"), { month: "long", timeZone: "UTC" });
}

/** "Te quedan 1.234 este mes", the line next to adding recipients and scheduling. */
export function quotaLeftText(q: Pick<EmailMarketingQuota, "remaining">, t: Translate = es): string {
  if (q.remaining <= 0) return t("libTexts.emailCampaigns.noneLeft");
  return q.remaining === 1
    ? t("libTexts.emailCampaigns.oneLeft")
    : t("libTexts.emailCampaigns.manyLeft", { count: formatCount(q.remaining) });
}

/** The counter on top of the page: what was sent of the month's, and what is left. */
export function quotaSummary(q: EmailMarketingQuota, t: Translate = es): { title: string; detail: string; exhausted: boolean } {
  const month = monthName(q.month, t);
  const title = t("libTexts.emailCampaigns.quotaTitle", { month, sent: formatCount(q.planSent), cap: formatCount(q.cap) });
  const parts = [quotaLeftText(q, t) + "."];
  if (q.packRemaining > 0) {
    parts.push(t("libTexts.emailCampaigns.quotaPack", { count: formatCount(q.packRemaining) }));
  }
  if (q.neverPaidCap) {
    parts.push(t("libTexts.emailCampaigns.quotaNeverPaid", { cap: formatCount(q.cap) }));
  } else {
    parts.push(t("libTexts.emailCampaigns.quotaResets", { day: spanishDay(q.resetsOn, t), cap: formatCount(q.cap) }));
  }
  return { title, detail: parts.join(" "), exhausted: q.remaining <= 0 };
}

/** "Bono de 1.000 emails por 15,00 €": the bono as the page offers it (a final price: KiraRoom adds no VAT, D6). */
export function packOfferText(pack: { emails: number; priceCents: number }, t: Translate = es): string {
  return t("libTexts.emailCampaigns.packOffer", { count: formatCount(pack.emails), price: packPrice(pack.priceCents) });
}

/** A bono's price, in what KiraRoom charges salons in. */
export function packPrice(cents: number): string {
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
}

/**
 * Before sending or scheduling: what happens if the campaign has more
 * recipients than emails left this month. Null when it all fits.
 */
export function quotaWarning(
  pending: number,
  q: Pick<EmailMarketingQuota, "remaining" | "resetsOn" | "pack"> | null,
  t: Translate = es,
): string | null {
  if (!q || pending <= q.remaining) return null;
  const left =
    q.remaining <= 0
      ? t("libTexts.emailCampaigns.noneLeft")
      : t("libTexts.emailCampaigns.onlyLeft", { count: formatCount(q.remaining) });
  const bono = q.pack ? t("libTexts.emailCampaigns.orBuyPack") : "";
  return t("libTexts.emailCampaigns.warning", { left, day: spanishDay(q.resetsOn, t), bono });
}

/** The buttons a campaign card shows. */
export interface CampaignActions {
  sendToAll: boolean;
  recipients: boolean;
  edit: boolean;
  schedule: boolean;
  sendNow: boolean;
  unschedule: boolean;
  activate: boolean;
  deactivate: boolean;
  retryFailed: boolean;
  archive: boolean;
  unarchive: boolean;
  delete: boolean;
}

type CampaignLike = Pick<EmailCampaign, "status" | "campaignType" | "emailsSent"> &
  Partial<Pick<EmailCampaign, "archivedAt" | "failedCount">>;

export function campaignActions(c: CampaignLike): CampaignActions {
  const reengagement = c.campaignType === "reengagement";
  const archived = !!c.archivedAt;
  const draft = c.status === "draft" && !archived;
  // A campaign that emailed anyone is archived, not deleted: its recipient
  // rows carry the unsubscribe links already in the clients' inboxes.
  const emailed = (c.emailsSent ?? 0) > 0;
  return {
    // One-shot sends are for one-shot campaigns: a re-engagement campaign
    // writes to each client when she has been away long enough.
    sendToAll: draft && !reengagement,
    recipients: draft && !reengagement,
    edit: draft,
    schedule: draft && !reengagement,
    sendNow: draft && !reengagement,
    unschedule: c.status === "scheduled",
    activate: draft && reengagement,
    deactivate: c.status === "active" && reengagement,
    retryFailed: c.status === "sent" && (c.failedCount ?? 0) > 0 && !archived,
    archive: !archived && (["sent", "failed", "cancelled"].includes(c.status) || (c.status === "draft" && emailed)),
    unarchive: archived,
    delete: !archived && !emailed && ["draft", "failed", "cancelled"].includes(c.status),
  };
}

/** "" from an optional field is "not given": the server wants it left out. */
export function optionalText(value: string | null | undefined): string | undefined {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** The instant the salon's clock reads `time` on `day`: what the schedule means. */
export function scheduledInstantIso(day: string, time: string, timeZone: string): string {
  return salonInstant(day, time, timeZone).toISOString();
}

/** "lunes, 3 de noviembre de 2026, 10:30", on the salon's clock. */
export function formatSalonDateTime(iso: string, timeZone: string, t: Translate = es): string {
  return new Date(iso).toLocaleString(t("libTexts.locale"), {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
}

const EXCLUSION_REASONS: CampaignExclusionReason[] = ["no_visit", "refused", "suppressed", "no_email", "inactive"];

/** Why a client is left out, in a language (libTexts.emailCampaigns.exclusion). */
export function exclusionLabels(t: Translate = es): Record<CampaignExclusionReason, string> {
  return Object.fromEntries(EXCLUSION_REASONS.map((r) => [r, t(`libTexts.emailCampaigns.exclusion.${r}`)])) as Record<
    CampaignExclusionReason,
    string
  >;
}

/** In Spanish; exclusionLabels(t) for the salon's language. */
export const EXCLUSION_LABELS: Record<CampaignExclusionReason, string> = exclusionLabels();

/**
 * "12 clientas no pueden recibir campañas: 8 no han venido nunca (...), 4 no
 * quieren recibir promociones." Null when nobody is left out.
 */
export function exclusionSummary(
  excluded: Partial<Record<CampaignExclusionReason, number>>,
  t: Translate = es,
): string | null {
  const order = EXCLUSION_REASONS;
  const parts = order
    .filter((reason) => (excluded[reason] ?? 0) > 0)
    .map((reason) => {
      const n = excluded[reason] as number;
      return `${n} ${t(`libTexts.emailCampaigns.excludedWhy.${reason}_${n === 1 ? "one" : "other"}`)}`;
    });
  if (parts.length === 0) return null;
  const total = order.reduce((sum, r) => sum + (excluded[r] ?? 0), 0);
  const head =
    total === 1
      ? t("libTexts.emailCampaigns.excludedOne")
      : t("libTexts.emailCampaigns.excludedMany", { count: total });
  return `${head}: ${parts.join(", ")}.`;
}

/** What the confirm dialog says before sending: exactly what will happen. */
export function sendConfirmText(action: "send" | "sendAll", pending: number, t: Translate = es): string {
  if (action === "sendAll") return t("libTexts.emailCampaigns.confirmSendAll");
  const who =
    pending === 1
      ? t("libTexts.emailCampaigns.confirmWhoOne")
      : t("libTexts.emailCampaigns.confirmWhoMany", { count: pending });
  return t("libTexts.emailCampaigns.confirmSend", { who });
}

/** "Enviar a todas": how many will get it now (GET /email-campaigns/audience); null while it is counted. */
export function sendAllCountText(count: number | null, t: Translate = es): string {
  if (count === null) return t("email_campaigns.sendAllCount.counting");
  if (count === 0) return t("email_campaigns.sendAllCount.none");
  return count === 1
    ? t("email_campaigns.sendAllCount.one")
    : t("email_campaigns.sendAllCount.many", { count: formatCount(count) });
}

/** The card's progress line while sending, and its result after. */
export function campaignProgress(
  c: Pick<EmailCampaign, "status" | "emailsSent" | "totalRecipients"> &
    Partial<Pick<EmailCampaign, "pendingCount" | "failedCount" | "lastError">>,
  t: Translate = es,
): string | null {
  const failed = c.failedCount ?? 0;
  const counts = { sent: c.emailsSent, total: c.totalRecipients };
  // Paused at the month's cap: the reason, with how far it got.
  if (c.status === "sending" && c.lastError) {
    return t("libTexts.emailCampaigns.sentSoFar", { ...counts, error: c.lastError });
  }
  if (c.status === "sending") {
    return (
      t("libTexts.emailCampaigns.sending", counts) +
      (failed > 0 ? t("libTexts.emailCampaigns.sendingFailed", { count: failed }) : "")
    );
  }
  if (c.status === "sent") {
    if (c.lastError) return c.lastError;
    return failed > 0
      ? `${failed} ${failed === 1 ? t("libTexts.emailCampaigns.failedOne") : t("libTexts.emailCampaigns.failedMany")}`
      : null;
  }
  return c.lastError ?? null;
}

/** Whether the server refused because the plan does not include campaigns. */
export function isPlanBlocked(error: unknown): boolean {
  // Duck-typed (ApiError carries status and code) so this file stays free of the API client.
  const e = error as { status?: unknown; code?: unknown } | null;
  return !!e && typeof e === "object" && e.status === 403 && e.code === "FEATURE_NOT_IN_PLAN";
}

/** A message for a toast: the server's own when it sent one. */
export function errorMessage(error: unknown, fallback?: string, t: Translate = es): string {
  if (isPlanBlocked(error)) return t("libTexts.emailCampaigns.planBlocked");
  return error instanceof Error && error.message ? error.message : (fallback ?? t("libTexts.emailCampaigns.genericError"));
}
