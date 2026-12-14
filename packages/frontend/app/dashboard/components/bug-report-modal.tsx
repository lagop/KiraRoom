"use client";

import { useEffect, useState } from "react";
import { X, Bug, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import apiClient from "@/lib/api";
import { getCurrentUser } from "@/lib/utils";
import { useTranslations } from "@/lib/use-translation";
import { RichText, bold } from "@/components/rich-text";

interface BugReportModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Bug-report modal. Sprint 1 Workstream 1.5 deliverable, with the
 * completion gap (Sprint 2 review, A2.1) closed in 2026-07-17:
 *
 *   - Shows the logged-in user's email: the backend sends the
 *     acknowledgement to the account's own address only.
 *   - Captures `currentUrl` (window.location.href) and `appVersion`
 *     (NEXT_PUBLIC_APP_VERSION or "dev") automatically.
 *   - Shows the backend-returned tracking id on success so the
 *     reporter can reference it later.
 *
 * Without a session there is no acknowledgement (BugReportService.submit),
 * but the report still reaches the founder.
 */
export function BugReportModal({ open, onClose }: BugReportModalProps) {
  const t = useTranslations();
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<null | {
    id: string;
    shortId: string;
  }>(null);
  const [error, setError] = useState<string | null>(null);

  // Reset state when the modal closes, and pre-fill email from the
  // current session the next time it opens.
  useEffect(() => {
    if (!open) {
      setSubject("");
      setDescription("");
      setEmail("");
      setSubmitting(false);
      setSubmitted(null);
      setError(null);
      return;
    }
    try {
      const u = getCurrentUser();
      if (u?.email) setEmail(u.email);
    } catch {
      /* getCurrentUser failed (e.g. SSR-ish state) — leave email blank */
    }
  }, [open]);

  // Close on Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!subject.trim() || !description.trim()) {
      setError(t("dashboard.bugReport.required"));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.reportBug({
        subject: subject.trim(),
        description: description.trim(),
        currentUrl: typeof window !== "undefined" ? window.location.href : undefined,
        appVersion:
          process.env.NEXT_PUBLIC_APP_VERSION || "dev",
      });
      setSubmitted({ id: res.id, shortId: res.id.slice(0, 8) });
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        t("dashboard.bugReport.sendFailed");
      setError(typeof msg === "string" ? msg : JSON.stringify(msg));
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bug-report-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.5)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 100,
        padding: 16,
      }}
    >
      <div
        style={{
          background: "#fff",
          borderRadius: 16,
          width: "100%",
          maxWidth: 560,
          maxHeight: "90vh",
          overflow: "auto",
          boxShadow: "0 24px 48px rgba(15, 23, 42, 0.18)",
        }}
      >
        {submitted ? (
          <div style={{ padding: 32, textAlign: "center" }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 56,
                height: 56,
                borderRadius: 999,
                background: "#dcfce7",
                marginBottom: 16,
              }}
            >
              <CheckCircle2 className="w-7 h-7 text-emerald-600" />
            </div>
            <h2
              id="bug-report-title"
              style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}
            >
              {t("dashboard.bugReport.thanks")}
            </h2>
            <p style={{ color: "#64748b", marginBottom: 16 }}>
              {email.trim() ? (
                <RichText text={t("dashboard.bugReport.ackTo")} params={{ email: email.trim() }} marks={bold} />
              ) : (
                <>{t("dashboard.bugReport.sentToTeam")}</>
              )}
            </p>
            <p
              style={{
                fontSize: 13,
                color: "#94a3b8",
                background: "#f1f5f9",
                padding: 12,
                borderRadius: 8,
                marginBottom: 24,
              }}
            >
              <RichText text={t("dashboard.bugReport.trackingId")} params={{ id: submitted.shortId }} marks={bold} />
              <br />
              {t("dashboard.bugReport.trackingHint")}
            </p>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: "10px 20px",
                background: "#4f46e5",
                color: "#fff",
                border: "none",
                borderRadius: 8,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {t("common.close")}
            </button>
          </div>
        ) : (
          <form onSubmit={submit}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "20px 24px",
                borderBottom: "1px solid #e2e8f0",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Bug className="w-5 h-5 text-rose-600" />
                <h2
                  id="bug-report-title"
                  style={{ fontSize: 18, fontWeight: 700, margin: 0 }}
                >
                  {t("dashboard.bugReport.title")}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t("common.close")}
                style={{
                  background: "transparent",
                  border: "none",
                  fontSize: 22,
                  cursor: "pointer",
                  color: "#64748b",
                  lineHeight: 1,
                }}
              >
                ×
              </button>
            </div>

            <div style={{ padding: 24 }}>
              <p
                style={{
                  fontSize: 13,
                  color: "#64748b",
                  marginBottom: 16,
                }}
              >
                {t("dashboard.bugReport.intro")}
              </p>

              <label
                style={{
                  display: "block",
                  marginBottom: 12,
                  fontSize: 13,
                  fontWeight: 500,
                  color: "#0f172a",
                }}
              >
                {t("dashboard.bugReport.subject")}
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  maxLength={200}
                  required
                  placeholder={t("dashboard.bugReport.subjectPlaceholder")}
                  style={{
                    display: "block",
                    width: "100%",
                    marginTop: 4,
                    padding: "8px 12px",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    fontSize: 14,
                  }}
                />
              </label>

              <label
                style={{
                  display: "block",
                  marginBottom: 12,
                  fontSize: 13,
                  fontWeight: 500,
                  color: "#0f172a",
                }}
              >
                {t("common.description")}
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  required
                  rows={5}
                  maxLength={4000}
                  placeholder={t("dashboard.bugReport.descriptionPlaceholder")}
                  style={{
                    display: "block",
                    width: "100%",
                    marginTop: 4,
                    padding: "8px 12px",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    fontSize: 14,
                    resize: "vertical",
                  }}
                />
              </label>

              {email && (
                <p style={{ marginBottom: 16, fontSize: 13, color: "#64748b" }}>
                  <RichText text={t("dashboard.bugReport.ackToAccount")} params={{ email }} marks={bold} />
                </p>
              )}

              {error && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 8,
                    padding: 12,
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    borderRadius: 6,
                    color: "#991b1b",
                    fontSize: 13,
                    marginBottom: 12,
                  }}
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: 8,
                }}
              >
                <button
                  type="button"
                  onClick={onClose}
                  disabled={submitting}
                  style={{
                    padding: "8px 16px",
                    background: "#fff",
                    color: "#0f172a",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    fontWeight: 500,
                    cursor: "pointer",
                  }}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 16px",
                    background: "#4f46e5",
                    color: "#fff",
                    border: "none",
                    borderRadius: 6,
                    fontWeight: 600,
                    cursor: "pointer",
                    opacity: submitting ? 0.6 : 1,
                  }}
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Bug className="w-4 h-4" />
                  )}
                  {t("dashboard.bugReport.send")}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export default BugReportModal;