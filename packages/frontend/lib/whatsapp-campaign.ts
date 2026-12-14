import type { WhatsAppCampaign } from "./api";
import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");

/**
 * What the WhatsApp campaigns page shows. Kept apart from the page so the
 * wording of each state is tested: a campaign waiting for Meta must never
 * read as "sent", and a rejected one must say why.
 */

/** Same limit and footer as the server (whatsapp/campaigns/campaign-template.ts). */
export const MAX_BODY_LENGTH = 1024;
export const CAMPAIGN_FOOTER = "Responde BAJA si no quieres más promociones";

export type Tone = "gray" | "amber" | "blue" | "green" | "red";

/**
 * When campaigns go out (the server's withinCampaignWindow): 9:00 to 21:00
 * on the salon's clock, never on Sunday. What is left on Saturday evening
 * waits for Monday at 9:00.
 */
export function sendingWindow(t: Translate = es): string {
  return t("libTexts.whatsappCampaign.sendingWindow");
}

/** In Spanish; sendingWindow(t) for the salon's language. */
export const SENDING_WINDOW = sendingWindow();

/** Campaigns are Pro and Empresa: the page says so, with a link to Facturación. */
export function planNotice(t: Translate = es): string {
  return t("libTexts.whatsappCampaign.planNotice");
}

/** In Spanish; planNotice(t) for the salon's language. */
export const PLAN_NOTICE = planNotice();
export const BILLING_HREF = "/dashboard/billing";

/** 403 FEATURE_NOT_IN_PLAN: the plan does not include campaigns. */
export function isPlanBlocked(error: unknown): boolean {
  // Duck-typed (ApiError carries status and code) so this file stays free of the API client.
  const e = error as { status?: unknown; code?: unknown } | null;
  return !!e && typeof e === "object" && e.status === 403 && e.code === "FEATURE_NOT_IN_PLAN";
}

export interface CampaignLabel {
  text: string;
  tone: Tone;
  /** A second line: Meta's reason, the schedule, what went wrong. */
  detail?: string;
}

export function campaignLabel(c: WhatsAppCampaign, formatDate: (iso: string) => string, t: Translate = es): CampaignLabel {
  const k = (key: string, params?: Record<string, unknown>) => t(`libTexts.whatsappCampaign.${key}`, params);
  switch (c.status) {
    case "draft":
      return c.templateStatus === "REJECTED"
        ? {
            text: k("rejected"),
            tone: "red",
            detail: k("rejectedDetail", { reason: rejectionReason(c.templateReason, t) }),
          }
        : { text: k("draft"), tone: "gray" };
    case "scheduled":
      if (c.templateStatus !== "APPROVED") {
        return {
          text: k("inReview"),
          tone: "amber",
          detail: c.scheduledAt
            ? k("inReviewDetailAt", { date: formatDate(c.scheduledAt) })
            : k("inReviewDetail"),
        };
      }
      return c.scheduledAt && new Date(c.scheduledAt).getTime() > Date.now()
        ? { text: k("scheduled"), tone: "blue", detail: k("scheduledDetail", { date: formatDate(c.scheduledAt) }) }
        : { text: k("approved"), tone: "blue", detail: k("approvedDetail") };
    case "sending":
      return { text: k("sending"), tone: "blue", detail: k("sendingDetail", { count: c.totalRecipients }) };
    case "paused":
      // A problem with the salon's WhatsApp account or Meta's template: the
      // clients not yet reached are waiting for "Reanudar".
      return {
        text: k("paused"),
        tone: "amber",
        detail: k("pausedDetail", { error: c.lastError ?? k("pausedFallback") }),
      };
    case "completed": {
      if (c.lastError) return { text: k("noRecipients"), tone: "gray", detail: c.lastError };
      const when = c.completedAt ? formatDate(c.completedAt) : undefined;
      if (c.failed > 0) {
        const failed = k(c.failed === 1 ? "failedOne" : "failedMany", { failed: c.failed, total: c.totalRecipients });
        return { text: k("sentWithErrors"), tone: "amber", detail: when ? `${when} · ${failed}` : failed };
      }
      return { text: k("sent"), tone: "green", detail: when };
    }
    case "failed":
      return { text: k("notSent"), tone: "red", detail: c.lastError ?? undefined };
    case "cancelled":
      return { text: k("cancelled"), tone: "gray" };
    default:
      return { text: c.status, tone: "gray" };
  }
}

/** Meta's rejection codes, in words a salon understands. */
export function rejectionReason(code: string | null | undefined, t: Translate = es): string {
  switch ((code ?? "").toUpperCase()) {
    case "PROMOTIONAL":
    case "INCORRECT_CATEGORY":
      return t("libTexts.whatsappCampaign.reason.category");
    case "ABUSIVE_CONTENT":
      return t("libTexts.whatsappCampaign.reason.abusive");
    case "INVALID_FORMAT":
      return t("libTexts.whatsappCampaign.reason.format");
    case "SCAM":
      return t("libTexts.whatsappCampaign.reason.scam");
    case "":
    case "NONE":
      return t("libTexts.whatsappCampaign.reason.none");
    default:
      return code as string;
  }
}

/** The message as a client would read it, with an example name. */
export function previewBody(body: string, exampleName = "Ana"): string {
  return body.replace(/\{\{\s*nombre\s*\}\}/gi, exampleName);
}

/** The server's checks, to warn while typing (the server has the last word). */
export function bodyProblem(raw: string, t: Translate = es): string | null {
  const text = raw.trim();
  if (!text) return null;
  // The marker stays "{{nombre}}" in every language: the server checks for it.
  const names = text.match(/\{\{\s*nombre\s*\}\}/gi) ?? [];
  if (names.length > 1) return t("libTexts.whatsappCampaign.body.nameTwice");
  if (/\{\{(?!\s*nombre\s*\}\})/i.test(text)) return t("libTexts.whatsappCampaign.body.onlyName");
  if (/^\{\{\s*nombre\s*\}\}/i.test(text) || /\{\{\s*nombre\s*\}\}$/i.test(text)) {
    return t("libTexts.whatsappCampaign.body.nameAtEdge");
  }
  if (text.length > MAX_BODY_LENGTH) {
    return t("libTexts.whatsappCampaign.body.tooLong", { max: MAX_BODY_LENGTH, length: text.length });
  }
  if (/\n{3,}/.test(text)) return t("libTexts.whatsappCampaign.body.blankLines");
  return null;
}

/**
 * Which actions a campaign allows in its current state. Without a plan that
 * includes campaigns, only stopping and deleting are left.
 */
export function campaignActions(c: WhatsAppCampaign, planIncludes = true) {
  return {
    edit: planIncludes && c.status === "draft",
    submit: planIncludes && c.status === "draft",
    resume: planIncludes && c.status === "paused",
    cancel: c.status === "scheduled" || c.status === "sending" || c.status === "paused",
    remove: c.status !== "sending",
  };
}

/** The counts line under a campaign that started sending; null before that. */
export function campaignStats(c: WhatsAppCampaign, t: Translate = es): string | null {
  const started = c.status === "sending" || c.status === "paused" || c.status === "completed" || c.status === "cancelled";
  if (!started || c.totalRecipients <= 0) return null;
  const k = (key: string, count: number | undefined) => t(`libTexts.whatsappCampaign.stats.${key}`, { count });
  const parts = [
    k("recipients", c.totalRecipients),
    k("sent", c.sent),
    k("delivered", c.delivered),
    k("read", c.read),
    k("failed", c.failed),
    k("optedOut", c.optedOut),
  ];
  if ((c.status === "sending" || c.status === "paused") && (c.pending ?? 0) > 0) {
    parts.push(k("pending", c.pending));
  }
  return parts.join(" · ");
}

const NAME_TOKEN = "{{nombre}}";
const GREETING = `Hola ${NAME_TOKEN}, `;
const WORD_CHAR = /[A-Za-z0-9À-ÖØ-öø-ÿ]/;

/**
 * "Insertar {{nombre}}": puts the name where the cursor is. Meta refuses a
 * text that starts or ends with the name, so with the cursor at the start or
 * the end (or an empty message) it greets instead: "Hola {{nombre}}, ..."
 * at the start, merged with a "Hola" already there. Returns the new text and
 * where the cursor goes; a text that already has the name is left alone.
 */
export function insertName(body: string, start: number, end: number = start): { body: string; cursor: number } {
  if (/\{\{\s*nombre\s*\}\}/i.test(body)) return { body, cursor: start };
  const from = Math.max(0, Math.min(start, end, body.length));
  const to = Math.min(body.length, Math.max(start, end, from));
  const before = body.slice(0, from);
  const after = body.slice(to);

  if (before.trim() === "" || after.trim() === "") {
    let rest = body.trimStart();
    const hola = /^hola\b[\s,!.]*/i.exec(rest);
    if (hola) rest = rest.slice(hola[0].length);
    return { body: GREETING + rest, cursor: GREETING.length };
  }

  const insert =
    (WORD_CHAR.test(before.slice(-1)) || /[,.;:!?]$/.test(before) ? " " : "") +
    NAME_TOKEN +
    (WORD_CHAR.test(after.charAt(0)) ? " " : "");
  return { body: before + insert + after, cursor: before.length + insert.length };
}
