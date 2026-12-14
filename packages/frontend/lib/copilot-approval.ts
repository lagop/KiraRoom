/**
 * What an approval card shows (Copilot audit M9). The card used to guess
 * from the message's age: after 5 minutes every card said «Acción
 * caducada», executed ones included; before that an executed one showed
 * «Aprobar» again and clicking it gave «approval_not_pending:executed».
 * The coupon code was only in the JSON, and a permission refusal showed as
 * «Acción cancelada» with a tick.
 */
import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired" | "executed";

export type ApprovalCardState =
  | "pending" // waiting for Aprobar / Cancelar
  | "running" // approved, being carried out
  | "done"
  | "failed" // approved, but it went wrong
  | "forbidden" // no permission when it ran
  | "cancelled"
  | "expired";

export interface ApprovalInfo {
  status: ApprovalStatus;
  expiresAt: string;
  result?: unknown;
}

function resultObject(result: unknown): Record<string, unknown> {
  return result && typeof result === "object" ? (result as Record<string, unknown>) : {};
}

export function approvalCardState(approval: ApprovalInfo, now: number = Date.now()): ApprovalCardState {
  const r = resultObject(approval.result);
  switch (approval.status) {
    case "pending":
      return new Date(approval.expiresAt).getTime() <= now ? "expired" : "pending";
    case "approved":
      return "running";
    case "executed":
      return r.error ? "failed" : "done";
    case "rejected":
      if (r.error === "forbidden") return "forbidden";
      return r.error ? "failed" : "cancelled";
    case "expired":
      return "expired";
  }
}

/** Plain lines about the result: the tool's own message, a coupon code. */
export function approvalResultLines(result: unknown, t: Translate = es): string[] {
  const r = resultObject(result);
  const lines: string[] = [];
  if (typeof r.code === "string" && r.code) {
    const until =
      typeof r.validUntil === "string" ? " " + t("libTexts.copilotApproval.validUntil", { day: spanishDay(r.validUntil) }) : "";
    lines.push(t("libTexts.copilotApproval.code", { code: r.code, until }));
  }
  if (typeof r.message === "string" && r.message.trim()) lines.push(r.message.trim());
  return lines;
}

function spanishDay(isoDay: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDay);
  return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : isoDay;
}

/** The statuses' names on the usage page, in a language (libTexts.copilotApproval.status). */
export function approvalStatusLabels(t: Translate = es): Record<ApprovalStatus, string> {
  return {
    executed: t("libTexts.copilotApproval.status.executed"),
    approved: t("libTexts.copilotApproval.status.approved"),
    rejected: t("libTexts.copilotApproval.status.rejected"),
    expired: t("libTexts.copilotApproval.status.expired"),
    pending: t("libTexts.copilotApproval.status.pending"),
  };
}

/** Spanish names for the statuses on the usage page; approvalStatusLabels(t) for the salon's language. */
export const APPROVAL_STATUS_LABEL: Record<ApprovalStatus, string> = approvalStatusLabels();

/**
 * The card's state from an error on Aprobar/Cancelar: the server says the
 * action is no longer pending (another tab, a double click, it expired).
 */
export function stateFromResolveError(message: string, status?: number): ApprovalCardState | null {
  if (status === 410 || message.includes("approval_expired") || message.includes("approval_not_pending:expired")) {
    return "expired";
  }
  const m = /approval_not_pending:(\w+)/.exec(message);
  if (!m) return null;
  switch (m[1]) {
    case "executed":
      return "done";
    case "approved":
      return "running";
    case "rejected":
      return "cancelled";
    default:
      return null;
  }
}
