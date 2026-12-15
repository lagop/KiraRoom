"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Star, Filter, ExternalLink, AlertCircle, CheckCircle2, MessageCircle } from "lucide-react";
import apiClient, { Review, ReviewAnalytics, ReviewSettings } from "@/lib/api";
import { safeHttpUrl } from "@/lib/safe-url";
import { useToast } from "@/components/ui/use-toast";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale } from "@/lib/salon-money";
import {
  LEGACY_REJECTION_REASON,
  rejectionReasons,
  moderationLine,
  publicVisibilityNote,
  requestsHeadline,
  whatsappChannelView,
} from "@/lib/reviews";

const STATUS_LABEL: Record<Review["status"], string> = {
  pending: "reviews.status_pending",
  moderation: "reviews.status_moderation",
  published: "reviews.status_published",
  rejected: "reviews.status_rejected",
};

const SOURCE_LABEL: Record<string, string> = {
  email_link: "email",
  sms_link: "SMS",
  whatsapp_link: "WhatsApp",
};

type Translate = (key: string, params?: Record<string, any>) => string;

/** useTranslations() gives a new t on every render: callbacks that must not change read it from here. */
function useLatestT(): Translate {
  const t = useTranslations();
  const ref = useRef(t);
  ref.current = t;
  return useCallback((key: string, params?: Record<string, any>) => ref.current(key, params), []);
}

export default function ReviewsDashboardPage() {
  const dateLocale = useSalonDateLocale();
  const { toast } = useToast();
  const t = useLatestT();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [analytics, setAnalytics] = useState<ReviewAnalytics | null>(null);
  const [settings, setSettings] = useState<ReviewSettings | null>(null);
  const [rating, setRating] = useState<number | "all">("all");
  const [status, setStatus] = useState<string>("");
  const [loading, setLoading] = useState(true);
  // The review about to be rejected or hidden, and the reason picked for it.
  const [rejecting, setRejecting] = useState<Review | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, stats] = await Promise.all([
        apiClient.listReviews({
          rating: rating === "all" ? undefined : Number(rating),
          status: status || undefined,
        }),
        apiClient.getReviewAnalytics(),
      ]);
      setReviews(list);
      setAnalytics(stats);
    } catch (err: any) {
      toast({ title: err?.message ?? t("reviews.load_error"), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [rating, status, toast, t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    apiClient
      .getReviewSettings()
      .then(setSettings)
      .catch(() => setSettings(null));
  }, []);

  const reasons = settings?.policy.rejectionReasons?.length ? settings.policy.rejectionReasons : rejectionReasons(t);
  const graceDays = settings?.policy.moderationGraceDays ?? 7;

  async function approve(id: string) {
    try {
      await apiClient.moderateReview(id, "approve");
      toast({ title: t("reviews.status_published") });
      await load();
    } catch (err: any) {
      toast({ title: err?.message ?? t("common.error"), variant: "destructive" });
    }
  }

  function askReject(r: Review) {
    setReason(r.moderationReason && r.moderationReason !== LEGACY_REJECTION_REASON ? r.moderationReason : "");
    setRejecting(r);
  }

  async function confirmReject() {
    if (!rejecting) return;
    if (!reason) {
      toast({ title: t("reviews.choose_reason"), variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await apiClient.moderateReview(rejecting.id, "reject", reason);
      toast({ title: rejecting.status === "published" ? t("reviews.hidden") : t("reviews.status_rejected") });
      setRejecting(null);
      await load();
    } catch (err: any) {
      toast({ title: err?.message ?? t("common.error"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 truncate">{t("reviews.title")}</h1>
        <p className="text-gray-500 mt-1">{requestsHeadline(settings, t)}</p>
      </div>

      {settings && (
        <SettingsCard settings={settings} onSaved={setSettings} />
      )}

      <div className="bg-white border border-gray-200 rounded-xl p-4 text-sm text-gray-600 space-y-1">
        <div className="font-medium text-gray-900">{t("reviews.how_published")}</div>
        <p>{t("reviews.policy_reasons", { reasons: reasons.map((r) => r.label.toLowerCase()).join(", ") })}</p>
        <p>{t("reviews.policy_grace", { days: graceDays })}</p>
      </div>

      {analytics && (analytics.legacyRejections ?? 0) > 0 && (
        <div className="flex items-start gap-2 text-sm bg-amber-50 text-amber-800 p-3 rounded-xl">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {t(analytics.legacyRejections === 1 ? "reviews.legacy_one" : "reviews.legacy_other", {
              count: analytics.legacyRejections,
            })}{" "}
            <button type="button" className="underline" onClick={() => setStatus("rejected")}>
              {t("reviews.see_rejected")}
            </button>
          </span>
        </div>
      )}

      {analytics && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Card
            label={t("reviews.average_rating")}
            value={analytics.total ? analytics.averageRating.toFixed(1) : "—"}
            hint={t(analytics.total === 1 ? "reviews.ratings_one" : "reviews.ratings_other", { count: analytics.total })}
          />
          <Card
            label={t("reviews.requests_sent")}
            value={String(analytics.requestsSent)}
            hint={t("reviews.answered_percent", { percent: Math.round(analytics.responseRate * 100) })}
          />
          <Card label={t("reviews.status_moderation")} value={String(analytics.pendingModeration)} />
          <Card
            label={t("reviews.opened_google")}
            value={String(analytics.googleClicks)}
            hint={t("reviews.opened_google_hint")}
          />
        </div>
      )}

      {analytics && analytics.total > 0 && (
        <div className="bg-white border border-gray-200 rounded-xl p-4 max-w-md">
          <div className="text-xs text-gray-500 uppercase mb-2">{t("reviews.distribution")}</div>
          <div className="space-y-1">
            {analytics.distribution
              .slice()
              .reverse()
              .map((count, idx) => {
                const stars = 5 - idx;
                const pct = Math.round((count / analytics.total) * 100);
                return (
                  <div key={stars} className="flex items-center gap-2 text-xs">
                    <span className="w-6">{stars}★</span>
                    <div className="flex-1 bg-gray-100 rounded h-2 overflow-hidden">
                      <div className="bg-yellow-400 h-full" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-10 text-right">{count}</span>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-xl p-4">
        <div className="flex flex-col gap-2 mb-4 sm:flex-row sm:items-center sm:gap-3">
          <Filter className="hidden w-4 h-4 text-gray-500 sm:block" />
          <select
            value={rating}
            onChange={(e) =>
              setRating(e.target.value === "all" ? "all" : Number(e.target.value))
            }
            className="w-full border border-gray-300 rounded px-2 py-1 text-sm sm:w-auto"
          >
            <option value="all">{t("reviews.all_stars")}</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {n}★
              </option>
            ))}
          </select>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="w-full border border-gray-300 rounded px-2 py-1 text-sm sm:w-auto"
          >
            <option value="">{t("reviews.filter_all_answered")}</option>
            <option value="moderation">{t("reviews.status_moderation")}</option>
            <option value="published">{t("reviews.filter_published")}</option>
            <option value="rejected">{t("reviews.filter_rejected")}</option>
            <option value="pending">{t("reviews.filter_pending")}</option>
          </select>
        </div>
        {loading ? (
          <div className="text-gray-500 text-sm">{t("reviews.loading")}</div>
        ) : reviews.length === 0 ? (
          <div className="text-gray-500 text-sm">
            {status === "pending"
              ? t("reviews.empty_pending")
              : t("reviews.empty")}
          </div>
        ) : (
          <div className="divide-y">
            {reviews.map((r) => {
              const legacy = r.status === "rejected" && r.moderationReason === LEGACY_REJECTION_REASON;
              const line = moderationLine(r, t);
              const visibility = publicVisibilityNote(r, t);
              return (
                <div key={r.id} className="py-3 flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
                  {r.status !== "pending" && (
                    <div className="flex shrink-0">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star
                          key={n}
                          className={`w-4 h-4 ${
                            n <= r.rating ? "fill-yellow-400 text-yellow-400" : "text-gray-200"
                          }`}
                        />
                      ))}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-gray-900">
                      {r.clientName ?? t("reviews.client_fallback")}
                      {r.serviceName && <span className="text-gray-500"> · {r.serviceName}</span>}
                      {r.professionalName && <span className="text-gray-500"> · {r.professionalName}</span>}
                    </div>
                    <div className="text-xs text-gray-500">
                      {new Date(r.submittedAt ?? r.createdAt).toLocaleString(dateLocale)}
                      {SOURCE_LABEL[r.source] && ` ${t("reviews.requested_by", { source: SOURCE_LABEL[r.source] })}`}
                      <span className="ml-2 text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-700">
                        {STATUS_LABEL[r.status] ? t(STATUS_LABEL[r.status]) : r.status}
                      </span>
                      {legacy && (
                        <span className="ml-2 text-xs px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                          {t("reviews.no_reason_legacy")}
                        </span>
                      )}
                      {r.googleLinkClickedAt && (
                        <span className="ml-2 text-xs px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">
                          {t("reviews.opened_google_badge")}
                        </span>
                      )}
                    </div>
                    {r.comment && <div className="text-sm text-gray-700 mt-1">{r.comment}</div>}
                    {line && (
                      <div className={`text-xs mt-1 ${legacy ? "text-amber-800" : "text-gray-500"}`}>{line}</div>
                    )}
                    {visibility && <div className="text-xs text-gray-500 mt-1">{visibility}</div>}
                    {r.status === "moderation" && (
                      <div className="text-xs text-gray-500 mt-1">
                        {t("reviews.grace_hint", { days: graceDays })}
                      </div>
                    )}
                  </div>
                  {r.status !== "pending" && (
                    <div className="flex gap-2 shrink-0">
                      {r.status !== "published" && (
                        <button
                          onClick={() => approve(r.id)}
                          className="text-xs text-green-700 hover:bg-green-50 px-2 py-1 rounded"
                        >
                          {t("reviews.approve")}
                        </button>
                      )}
                      {(r.status !== "rejected" || legacy) && (
                        <button
                          onClick={() => askReject(r)}
                          className="text-xs text-red-700 hover:bg-red-50 px-2 py-1 rounded"
                        >
                          {legacy ? t("reviews.pick_reason") : r.status === "published" ? t("reviews.hide") : t("reviews.reject")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={!!rejecting}
        title={rejecting?.status === "published" ? t("reviews.hide_title") : t("reviews.reject_title")}
        description={
          <div className="space-y-2 text-left">
            <p>{t("reviews.reject_description")}</p>
            <label className="block text-sm font-medium text-gray-700" htmlFor="review-reject-reason">
              {t("reviews.reason_label")}
            </label>
            <select
              id="review-reject-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm"
            >
              <option value="">{t("reviews.reason_placeholder")}</option>
              {reasons.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        }
        confirmLabel={rejecting?.status === "published" ? t("reviews.hide") : t("reviews.reject")}
        destructive
        loading={saving}
        onCancel={() => setRejecting(null)}
        onConfirm={confirmReject}
      />
    </div>
  );
}

function SettingsCard({
  settings,
  onSaved,
}: {
  settings: ReviewSettings;
  onSaved: (s: ReviewSettings) => void;
}) {
  const { toast } = useToast();
  const t = useTranslations();
  const [placeId, setPlaceId] = useState(settings.googlePlaceId ?? "");
  const [url, setUrl] = useState(settings.googleWriteReviewUrl ?? "");
  const [saving, setSaving] = useState(false);
  const [submittingTemplate, setSubmittingTemplate] = useState(false);
  const whatsapp = whatsappChannelView(settings.channels.whatsapp, t);

  async function submitTemplate() {
    setSubmittingTemplate(true);
    try {
      const next = await apiClient.submitReviewWhatsAppTemplate();
      onSaved(next);
      toast({ title: t("reviews.template_sent"), description: t("reviews.template_sent_description") });
    } catch (err: any) {
      toast({ title: t("reviews.template_error"), description: err?.message, variant: "destructive" });
    } finally {
      setSubmittingTemplate(false);
    }
  }

  async function save(patch: Parameters<typeof apiClient.updateReviewSettings>[0]) {
    setSaving(true);
    try {
      const next = await apiClient.updateReviewSettings(patch);
      onSaved(next);
      toast({ title: t("reviews.saved") });
    } catch (err: any) {
      toast({ title: err?.message ?? t("reviews.save_error"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-4">
      <h2 className="font-semibold text-gray-900">{t("reviews.settings_title")}</h2>

      <div className="space-y-2">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-gray-900">{t("reviews.auto_requests_title")}</div>
            <p className="text-xs text-gray-500">
              {t("reviews.auto_requests_description", {
                delayHours: settings.policy.delayHours,
                windowDays: Math.round((settings.policy.windowHours ?? 72) / 24),
                cooldownDays: settings.policy.clientCooldownDays,
              })}
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-sm shrink-0">
            <input
              type="checkbox"
              checked={settings.autoRequestsEnabled}
              disabled={saving || !settings.addOnActive}
              onChange={(e) => save({ autoRequestsEnabled: e.target.checked })}
            />
            {settings.autoRequestsEnabled ? t("reviews.enabled") : t("reviews.disabled")}
          </label>
        </div>
        {!settings.addOnActive && (
          <div className="flex items-start gap-2 text-xs bg-amber-50 text-amber-800 p-2 rounded">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              {t("reviews.addon_note")}{" "}
              <Link href="/dashboard/billing?buy=google_reviews_auto" className="underline">
                {t("reviews.see_addons")}
              </Link>
            </span>
          </div>
        )}
        {whatsapp && (
          <div className="rounded border border-gray-200 p-3 text-xs space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <MessageCircle className="w-4 h-4 text-green-600" />
              <span className="font-medium text-gray-900">WhatsApp</span>
              <span
                className={`rounded-full px-2 py-0.5 font-medium ${
                  {
                    gray: "bg-gray-100 text-gray-700",
                    amber: "bg-amber-100 text-amber-800",
                    green: "bg-green-100 text-green-800",
                    red: "bg-red-100 text-red-700",
                  }[whatsapp.tone]
                }`}
              >
                {whatsapp.label}
              </span>
            </div>
            <p className="text-gray-600">{whatsapp.detail}</p>
            {whatsapp.canSubmit && (
              <button
                type="button"
                disabled={submittingTemplate}
                onClick={submitTemplate}
                className="bg-green-600 text-white text-xs px-3 py-1.5 rounded hover:bg-green-700 disabled:opacity-50"
              >
                {submittingTemplate ? t("reviews.sending") : t("reviews.send_template")}
              </button>
            )}
            {whatsapp.needsConnection && (
              <Link href="/dashboard/settings/whatsapp" className="inline-block text-blue-700 underline">
                {t("reviews.connect_whatsapp")}
              </Link>
            )}
          </div>
        )}
        {settings.addOnActive && settings.autoRequestsEnabled && !settings.channels.email && (
          <div className="flex items-start gap-2 text-xs bg-amber-50 text-amber-800 p-2 rounded">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              {settings.channels.whatsapp === "APPROVED"
                ? t("reviews.no_email_whatsapp_only")
                : t("reviews.no_email_nothing")}
            </span>
          </div>
        )}
      </div>

      <div className="space-y-2 border-t pt-4">
        <div className="text-sm font-medium text-gray-900">{t("reviews.google_title")}</div>
        <p className="text-xs text-gray-500">{t("reviews.google_description")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            value={placeId}
            onChange={(e) => setPlaceId(e.target.value)}
            placeholder={t("reviews.place_id_placeholder")}
            className="border border-gray-300 rounded px-2 py-1.5 text-sm"
          />
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://g.page/r/…/review"
            className="border border-gray-300 rounded px-2 py-1.5 text-sm"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            disabled={saving}
            onClick={() => save({ googlePlaceId: placeId, googleWriteReviewUrl: url })}
            className="bg-purple-600 text-white text-sm px-3 py-1.5 rounded hover:bg-purple-700 disabled:opacity-50"
          >
            {t("common.save")}
          </button>
          {safeHttpUrl(settings.googleReviewLink) ? (
            <a
              href={safeHttpUrl(settings.googleReviewLink)!}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-sm text-blue-700 hover:underline"
            >
              <CheckCircle2 className="w-4 h-4" /> {t("reviews.test_link")} <ExternalLink className="w-3 h-3" />
            </a>
          ) : (
            <span className="text-xs text-gray-500">{t("reviews.no_link")}</span>
          )}
        </div>
        {!settings.googleApi.available && (
          <p className="text-xs text-gray-500">{t("reviews.google_api_unavailable")}</p>
        )}
      </div>
    </div>
  );
}

function Card({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4">
      <div className="text-xs text-gray-500 uppercase">{label}</div>
      <div className="text-2xl font-semibold text-gray-900 mt-1">{value}</div>
      {hint && <div className="text-xs text-gray-500 mt-1">{hint}</div>}
    </div>
  );
}
