"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, MessageCircle, Plus, Send, Trash2, X, Pencil, Ban, Users, Play } from "lucide-react";
import apiClient, {
  WhatsAppAudiencePreview,
  WhatsAppCampaign,
  WhatsAppConnection,
} from "@/lib/api";
import { useToast } from "@/components/ui/use-toast";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmailVerificationRequired } from "@/components/auth/email-verification-required";
import { RichText } from "@/components/rich-text";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale } from "@/lib/salon-money";
import { DEFAULT_LOCALE } from "@/lib/date-format";
import {
  BILLING_HREF,
  CAMPAIGN_FOOTER,
  MAX_BODY_LENGTH,
  planNotice,
  sendingWindow,
  Tone,
  bodyProblem,
  isPlanBlocked,
  campaignActions,
  campaignLabel,
  campaignStats,
  insertName,
  previewBody,
} from "@/lib/whatsapp-campaign";

const TONES: Record<Tone, string> = {
  gray: "bg-gray-100 text-gray-700",
  amber: "bg-amber-100 text-amber-800",
  blue: "bg-blue-100 text-blue-800",
  green: "bg-green-100 text-green-800",
  red: "bg-red-100 text-red-700",
};

const SEGMENTS = [
  { value: "", labelKey: "marketingScreen.whatsapp.segment_all" },
  { value: "30", labelKey: "marketingScreen.whatsapp.segment_30" },
  { value: "60", labelKey: "marketingScreen.whatsapp.segment_60" },
  { value: "90", labelKey: "marketingScreen.whatsapp.segment_90" },
  { value: "180", labelKey: "marketingScreen.whatsapp.segment_180" },
];

type CampaignAction = "submit" | "cancel" | "remove" | "resume";

interface FormState {
  id: string | null;
  name: string;
  body: string;
  segment: string;
  scheduledAt: string;
}

const EMPTY_FORM: FormState = { id: null, name: "", body: "", segment: "", scheduledAt: "" };

type Translate = (key: string, params?: Record<string, any>) => string;

/** useTranslations() gives a new t on every render: callbacks that must not change read it from here. */
function useLatestT(): Translate {
  const t = useTranslations();
  const ref = useRef(t);
  ref.current = t;
  return useCallback((key: string, params?: Record<string, any>) => ref.current(key, params), []);
}

const strongDark = { b: (c: string) => <strong className="text-gray-900">{c}</strong> };

function formatDate(iso: string, locale: string = DEFAULT_LOCALE) {
  return new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

/** <input type="datetime-local"> value for an ISO date, in the browser's zone. */
function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * WhatsApp promotions from the salon's own number. The salon writes the
 * message; Meta reviews it as a template (hours, sometimes a day); then it
 * goes, between 9:00 and 21:00 and never on Sunday, only to clients who
 * agreed to receive promotions by WhatsApp.
 *
 * Pro and Empresa only (whatsapp_marketing): on another plan the page shows
 * the past campaigns and a notice with the link to Facturación.
 */
export default function WhatsAppCampaignsPage() {
  const { toast } = useToast();
  const t = useLatestT();
  const dateLocale = useSalonDateLocale();
  const [connection, setConnection] = useState<WhatsAppConnection | null | undefined>(undefined);
  const [campaigns, setCampaigns] = useState<WhatsAppCampaign[]>([]);
  const [loading, setLoading] = useState(true);
  // Does the plan include campaigns? Unknown (null) until the server says;
  // a server without the check reads as yes, and its 403s still say no.
  const [planIncludes, setPlanIncludes] = useState<boolean | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [audience, setAudience] = useState<WhatsAppAudiencePreview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // The campaign action about to run, confirmed in the panel's dialog.
  const [pendingAct, setPendingAct] = useState<{ campaign: WhatsAppCampaign; action: CampaignAction } | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [conn, list, access] = await Promise.all([
        apiClient.getWhatsAppConnection().catch(() => null),
        apiClient.listWhatsAppCampaigns(),
        apiClient.getWhatsAppCampaignAccess().catch((err) => ({ included: !isPlanBlocked(err) })),
      ]);
      setConnection(conn);
      setCampaigns(list);
      setPlanIncludes(access.included);
    } catch (err: any) {
      if (isPlanBlocked(err)) {
        setPlanIncludes(false);
        setCampaigns([]);
        return;
      }
      toast({ title: t("marketingScreen.whatsapp.load_error"), description: err?.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    load();
  }, [load]);

  // While something waits for Meta or is being sent, refresh now and then.
  useEffect(() => {
    const active = campaigns.some((c) => c.status === "scheduled" || c.status === "sending");
    if (!active) return;
    const timer = setInterval(() => {
      apiClient.listWhatsAppCampaigns().then(setCampaigns).catch(() => undefined);
    }, 30_000);
    return () => clearInterval(timer);
  }, [campaigns]);

  // Audience of the form being edited.
  const segment = form?.segment ?? null;
  useEffect(() => {
    if (segment === null) return;
    setAudience(null);
    const handle = setTimeout(() => {
      apiClient
        .getWhatsAppCampaignAudience(segment ? Number(segment) : null)
        .then(setAudience)
        .catch(() => setAudience(null));
    }, 250);
    return () => clearTimeout(handle);
  }, [segment]);

  const problem = form ? bodyProblem(form.body, t) : null;
  const connected = !!connection?.isActive;
  const canCreate = connected && planIncludes !== false;

  /** A 403 FEATURE_NOT_IN_PLAN: the page switches to the plan notice. */
  function planError(err: unknown): boolean {
    if (!isPlanBlocked(err)) return false;
    setPlanIncludes(false);
    setForm(null);
    toast({
      title: t("marketingScreen.whatsapp.plan_error_title"),
      description: t("marketingScreen.whatsapp.plan_error_description"),
      variant: "destructive",
    });
    return true;
  }

  function openNew() {
    setForm({ ...EMPTY_FORM });
  }

  function openEdit(c: WhatsAppCampaign) {
    setForm({
      id: c.id,
      name: c.name,
      body: c.body,
      segment: c.segmentFilter?.inactiveDays ? String(c.segmentFilter.inactiveDays) : "",
      scheduledAt: toLocalInput(c.scheduledAt),
    });
  }

  async function save(andSubmit: boolean) {
    if (!form) return;
    if (!form.name.trim() || !form.body.trim()) {
      toast({ title: t("marketingScreen.whatsapp.name_and_body_required"), variant: "destructive" });
      return;
    }
    if (problem) {
      toast({ title: problem, variant: "destructive" });
      return;
    }
    setBusy("save");
    try {
      const input = {
        name: form.name.trim(),
        body: form.body.trim(),
        inactiveDays: form.segment ? Number(form.segment) : null,
        scheduledAt: form.scheduledAt ? new Date(form.scheduledAt).toISOString() : null,
      };
      const saved = form.id
        ? await apiClient.updateWhatsAppCampaign(form.id, input)
        : await apiClient.createWhatsAppCampaign(input);
      if (andSubmit) {
        await apiClient.submitWhatsAppCampaign(saved.id);
        toast({
          title: t("marketingScreen.whatsapp.submitted_title"),
          description: t("marketingScreen.whatsapp.submitted_description"),
        });
      } else {
        toast({ title: t("marketingScreen.whatsapp.draft_saved") });
      }
      setForm(null);
      await load();
    } catch (err: any) {
      if (planError(err)) return;
      toast({ title: t("marketingScreen.whatsapp.save_error"), description: err?.message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  async function performAct() {
    if (!pendingAct) return;
    const { campaign: c, action } = pendingAct;
    setBusy(c.id);
    try {
      if (action === "submit") await apiClient.submitWhatsAppCampaign(c.id);
      if (action === "cancel") await apiClient.cancelWhatsAppCampaign(c.id);
      if (action === "remove") await apiClient.deleteWhatsAppCampaign(c.id);
      if (action === "resume") {
        await apiClient.resumeWhatsAppCampaign(c.id);
        toast({ title: t("marketingScreen.whatsapp.resumed_title"), description: t("marketingScreen.whatsapp.resumed_description") });
      }
      await load();
    } catch (err: any) {
      if (planError(err)) return;
      toast({ title: t("marketingScreen.whatsapp.action_error"), description: err?.message, variant: "destructive" });
    } finally {
      setBusy(null);
      setPendingAct(null);
    }
  }

  const confirmCopy = pendingAct && {
    submit: {
      title: t("marketingScreen.whatsapp.confirm_submit_title", { name: pendingAct.campaign.name }),
      description: t("marketingScreen.whatsapp.confirm_submit_description"),
      confirmLabel: t("marketingScreen.whatsapp.send_to_review"),
      cancelLabel: t("common.cancel"),
      destructive: false,
    },
    cancel: {
      title: t("marketingScreen.whatsapp.confirm_cancel_title", { name: pendingAct.campaign.name }),
      description: t("marketingScreen.whatsapp.confirm_cancel_description"),
      confirmLabel: t("marketingScreen.whatsapp.confirm_cancel_cta"),
      cancelLabel: t("marketingScreen.whatsapp.confirm_cancel_keep"),
      destructive: true,
    },
    resume: {
      title: t("marketingScreen.whatsapp.confirm_resume_title", { name: pendingAct.campaign.name }),
      description: t("marketingScreen.whatsapp.confirm_resume_description", {
        pending: pendingAct.campaign.pending ? ` (${pendingAct.campaign.pending})` : "",
      }),
      confirmLabel: t("marketingScreen.whatsapp.resume"),
      cancelLabel: t("common.cancel"),
      destructive: false,
    },
    remove: {
      title: t("marketingScreen.whatsapp.confirm_remove_title", { name: pendingAct.campaign.name }),
      description: undefined,
      confirmLabel: t("marketingScreen.whatsapp.confirm_remove_cta"),
      cancelLabel: t("common.cancel"),
      destructive: true,
    },
  }[pendingAct.action];

  const preview = useMemo(() => (form ? previewBody(form.body) : ""), [form]);
  const hasName = !!form && /\{\{\s*nombre\s*\}\}/i.test(form.body);

  // Where the cursor is, never at the end: Meta refuses a text that ends
  // with the name (see insertName).
  function insertNameAtCursor() {
    if (!form) return;
    const el = bodyRef.current;
    const start = el ? el.selectionStart : form.body.length;
    const end = el ? el.selectionEnd : start;
    const next = insertName(form.body, start, end);
    setForm({ ...form, body: next.body });
    requestAnimationFrame(() => {
      if (!bodyRef.current) return;
      bodyRef.current.focus();
      bodyRef.current.setSelectionRange(next.cursor, next.cursor);
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t("marketingScreen.whatsapp.title")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">{t("marketingScreen.whatsapp.intro")}</p>
          <p className="mt-1 text-sm font-medium text-gray-700">{sendingWindow(t)}</p>
        </div>
        <button
          type="button"
          onClick={openNew}
          disabled={!canCreate}
          className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" /> {t("marketingScreen.whatsapp.new_campaign")}
        </button>
      </div>

      <EmailVerificationRequired />

      {planIncludes === false && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800" role="status">
          <p>{planNotice(t)}</p>
          <Link href={BILLING_HREF} className="mt-2 inline-block font-medium underline">
            {t("marketingScreen.whatsapp.see_plans")}
          </Link>
        </div>
      )}

      {connection === null && planIncludes !== false && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <RichText
            text={t("marketingScreen.whatsapp.connect_first")}
            marks={{
              link: (c) => (
                <Link href="/dashboard/settings/whatsapp" className="font-medium underline">
                  {c}
                </Link>
              ),
            }}
          />
        </div>
      )}

      <div className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-600">
        <p>
          <RichText text={t("marketingScreen.whatsapp.who_gets_it")} marks={strongDark} />
        </p>
        <p className="mt-2">
          <RichText text={t("marketingScreen.whatsapp.cost")} marks={strongDark} />
        </p>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-gray-500">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("marketingScreen.whatsapp.loading")}
        </div>
      ) : campaigns.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white p-10 text-center text-sm text-gray-500">
          <MessageCircle className="mx-auto mb-2 h-8 w-8 text-gray-300" />
          {t("marketingScreen.whatsapp.empty")}
        </div>
      ) : (
        <ul className="space-y-3">
          {campaigns.map((c) => {
            const label = campaignLabel(c, (iso) => formatDate(iso, dateLocale), t);
            const actions = campaignActions(c, planIncludes !== false);
            const stats = campaignStats(c, t);
            return (
              <li key={c.id} className="rounded-xl border border-gray-200 bg-white p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold text-gray-900">{c.name}</h2>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONES[label.tone]}`}>
                        {label.text}
                      </span>
                    </div>
                    {label.detail && <p className="mt-1 text-sm text-gray-600">{label.detail}</p>}
                    <p className="mt-2 line-clamp-2 whitespace-pre-line text-sm text-gray-500">{c.body}</p>
                    {stats && <p className="mt-2 text-xs text-gray-500">{stats}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {actions.edit && (
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
                        className="inline-flex items-center gap-1 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                      >
                        <Pencil className="h-3 w-3" /> {t("common.edit")}
                      </button>
                    )}
                    {actions.submit && (
                      <button
                        type="button"
                        disabled={!canCreate || busy === c.id}
                        onClick={() => setPendingAct({ campaign: c, action: "submit" })}
                        className="inline-flex items-center gap-1 rounded-md bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50"
                      >
                        <Send className="h-3 w-3" /> {t("marketingScreen.whatsapp.send_to_review")}
                      </button>
                    )}
                    {actions.resume && (
                      <button
                        type="button"
                        disabled={busy === c.id}
                        onClick={() => setPendingAct({ campaign: c, action: "resume" })}
                        className="inline-flex items-center gap-1 rounded-md bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50"
                      >
                        <Play className="h-3 w-3" /> {t("marketingScreen.whatsapp.resume")}
                      </button>
                    )}
                    {actions.cancel && (
                      <button
                        type="button"
                        disabled={busy === c.id}
                        onClick={() => setPendingAct({ campaign: c, action: "cancel" })}
                        className="inline-flex items-center gap-1 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                      >
                        <Ban className="h-3 w-3" /> {t("common.cancel")}
                      </button>
                    )}
                    {actions.remove && (
                      <button
                        type="button"
                        disabled={busy === c.id}
                        onClick={() => setPendingAct({ campaign: c, action: "remove" })}
                        className="inline-flex items-center gap-1 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50"
                        aria-label={t("marketingScreen.whatsapp.remove_aria", { name: c.name })}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {form && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4">
          <div className="my-8 w-full max-w-3xl rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
              <h2 className="text-lg font-semibold">{form.id ? t("marketingScreen.whatsapp.form_title_edit") : t("marketingScreen.whatsapp.form_title_new")}</h2>
              <button type="button" onClick={() => setForm(null)} aria-label={t("common.close")}>
                <X className="h-5 w-5 text-gray-500" />
              </button>
            </div>
            <div className="grid gap-6 p-6 md:grid-cols-2">
              <div className="space-y-4">
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-gray-700">{t("marketingScreen.whatsapp.name_label")}</span>
                  <input
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    maxLength={120}
                    placeholder={t("marketingScreen.whatsapp.name_placeholder")}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 flex items-center justify-between text-sm font-medium text-gray-700">
                    {t("marketingScreen.whatsapp.body_label")}
                    <button
                      type="button"
                      onClick={insertNameAtCursor}
                      disabled={hasName}
                      title={hasName ? t("marketingScreen.whatsapp.name_already_in") : undefined}
                      className="text-xs font-normal text-green-700 hover:underline disabled:cursor-not-allowed disabled:text-gray-400 disabled:no-underline"
                    >
                      {t("marketingScreen.whatsapp.insert_name")}
                    </button>
                  </span>
                  <textarea
                    ref={bodyRef}
                    value={form.body}
                    onChange={(e) => setForm({ ...form, body: e.target.value })}
                    rows={7}
                    placeholder={t("marketingScreen.whatsapp.body_placeholder")}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                  <span className={`mt-1 block text-xs ${problem ? "text-red-600" : "text-gray-500"}`}>
                    {problem ?? t("marketingScreen.whatsapp.char_count", { count: form.body.trim().length, max: MAX_BODY_LENGTH })}
                  </span>
                </label>
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-gray-700">{t("marketingScreen.whatsapp.audience_label")}</span>
                  <select
                    value={form.segment}
                    onChange={(e) => setForm({ ...form, segment: e.target.value })}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  >
                    {SEGMENTS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {t(s.labelKey)}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 flex items-start gap-1 text-xs text-gray-500">
                    <Users className="mt-0.5 h-3 w-3 shrink-0" />
                    {audience ? (
                      <span>
                        <RichText
                          text={t("marketingScreen.whatsapp.audience_now", {
                            eligible: audience.eligible,
                            withoutConsent: audience.withoutConsent,
                            withoutPhone: audience.withoutPhone,
                          })}
                          marks={{ b: (c) => <strong className="text-gray-800">{c}</strong> }}
                        />
                      </span>
                    ) : (
                      <span>{t("marketingScreen.whatsapp.calculating")}</span>
                    )}
                  </span>
                </label>
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-gray-700">{t("marketingScreen.whatsapp.when_label")}</span>
                  <input
                    type="datetime-local"
                    value={form.scheduledAt}
                    onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                  <span className="mt-1 block text-xs text-gray-500">
                    {t("marketingScreen.whatsapp.when_hint", { window: sendingWindow(t) })}
                  </span>
                </label>
              </div>

              <div>
                <span className="mb-1 block text-sm font-medium text-gray-700">{t("marketingScreen.whatsapp.preview_label")}</span>
                <div className="rounded-xl bg-[#e5ddd5] p-4">
                  <div className="max-w-[90%] rounded-lg rounded-tl-none bg-white px-3 py-2 text-sm shadow-sm">
                    <p className="whitespace-pre-line break-words text-gray-900">
                      {preview || <span className="text-gray-400">{t("marketingScreen.whatsapp.preview_empty")}</span>}
                    </p>
                    <p className="mt-2 text-xs text-gray-500">{CAMPAIGN_FOOTER}</p>
                  </div>
                </div>
                <p className="mt-3 text-xs text-gray-500">
                  {t("marketingScreen.whatsapp.meta_review_hint")}
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-gray-200 px-6 py-4 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setForm(null)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-50"
              >
                {t("common.close")}
              </button>
              <button
                type="button"
                disabled={busy === "save"}
                onClick={() => save(false)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
              >
                {t("marketingScreen.whatsapp.save_draft")}
              </button>
              <button
                type="button"
                disabled={busy === "save" || !canCreate || !!problem}
                onClick={() => save(true)}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
              >
                {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {t("marketingScreen.whatsapp.submit_to_meta")}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!pendingAct}
        title={confirmCopy?.title ?? ""}
        description={confirmCopy?.description}
        confirmLabel={confirmCopy?.confirmLabel}
        cancelLabel={confirmCopy?.cancelLabel}
        destructive={confirmCopy?.destructive}
        loading={!!pendingAct && busy === pendingAct.campaign.id}
        onCancel={() => setPendingAct(null)}
        onConfirm={performAct}
      />
    </div>
  );
}
