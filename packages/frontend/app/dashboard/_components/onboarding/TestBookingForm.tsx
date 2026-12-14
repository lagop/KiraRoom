"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import apiClient from "@/lib/api";
import { nextDay, todayIn, wizardOutcome } from "@/lib/onboarding-wizard";
import { useTranslations } from "@/lib/use-translation";

/**
 * The test booking: an appointment labelled «Prueba» that notifies nobody,
 * counts nowhere and deletes itself the next day. Saved through
 * POST /onboarding/wizard (owners and admins). Shown on «Más ajustes»
 * (/dashboard/onboarding), on «Comparte tu página» and in the wizard's
 * completion card.
 */

type WizardData = {
  timezone: string;
  hasServices: boolean;
  hasStaff: boolean;
  hasWorkingHours: boolean;
  hasFirstAppointment: boolean;
  /** The salon's active services (the picker). */
  services?: Array<{ id: string; name: string }>;
};

type SubmitResult = Awaited<ReturnType<typeof apiClient.submitOwnerOnboardingWizard>>;

/** The test client's name, filled in so the form can go as it is (a catalogue key). */
const DEFAULT_TEST_CLIENT_KEY = "onboarding.testBooking.defaultClient";

/** What the test booking does, in the salon's language (also on Compartir). */
export function TestBookingExplainer() {
  const t = useTranslations();
  return <>{t("onboarding.testBooking.explainer")}</>;
}

export function TestBookingForm({
  onLoaded,
  onCreated,
  showExplainer = true,
}: {
  /** Whether the salon already has an appointment (the «Más ajustes» tick). */
  onLoaded?: (data: { hasFirstAppointment: boolean }) => void;
  onCreated?: () => void;
  showExplainer?: boolean;
}) {
  const t = useTranslations();
  const [data, setData] = useState<WizardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitResult | null>(null);

  // null until typed in: the default name follows the salon's language.
  const [typedClientName, setClientName] = useState<string | null>(null);
  const clientName = typedClientName ?? t(DEFAULT_TEST_CLIENT_KEY);
  const [apService, setApService] = useState("");
  const [apDate, setApDate] = useState("");
  const [apTime, setApTime] = useState("10:00");

  useEffect(() => {
    apiClient
      .getOwnerOnboardingWizard()
      .then((d) => {
        setData(d);
        // Ready to send in one click: the first service, tomorrow at 10:00.
        setApService((cur) => cur || d.services?.[0]?.name || "");
        setApDate((cur) => cur || nextDay(todayIn(d.timezone)));
        onLoaded?.({ hasFirstAppointment: !!d.hasFirstAppointment });
      })
      .catch((e) => {
        const msg = e?.response?.data?.message || e?.message || t("onboarding.testBooking.loadFailed");
        setLoadError(typeof msg === "string" ? msg : JSON.stringify(msg));
      })
      .finally(() => setLoading(false));
    // Once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createTestBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!data) return;
    setSubmitError(null);
    setResult(null);
    if (!clientName.trim() || !apService || !apDate || !apTime) {
      setSubmitError(t("onboarding.testBooking.fillAll"));
      return;
    }
    if (apDate < todayIn(data.timezone)) {
      setSubmitError(t("onboarding.testBooking.notPast"));
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiClient.submitOwnerOnboardingWizard({
        firstAppointment: { clientName: clientName.trim(), serviceName: apService, date: apDate, time: apTime },
      });
      setResult(res);
      if (res.saved?.appointment) {
        setData({ ...data, hasFirstAppointment: true });
        onLoaded?.({ hasFirstAppointment: true });
        onCreated?.();
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || t("onboarding.testBooking.createFailed");
      setSubmitError(typeof msg === "string" ? msg : JSON.stringify(msg));
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-slate-600">
        <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
        {t("onboarding.testBooking.loading")}
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="flex items-start gap-2 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
        <span>{loadError ?? t("onboarding.testBooking.loadFailed")}</span>
      </div>
    );
  }

  const services = data.services ?? [];
  const outcome = result ? wizardOutcome(result, data, t) : null;

  return (
    <div>
      {showExplainer && <p className="text-sm text-slate-600 mb-3">{t("onboarding.testBooking.explainer")}</p>}
      {!data.hasStaff || services.length === 0 ? (
        <div className="p-3 bg-slate-50 border border-slate-200 rounded text-slate-700 text-sm flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <div>
            {(!data.hasStaff
              ? t("onboarding.testBooking.needsProfessional")
              : t("onboarding.testBooking.needsService")) + " "}
            <Link
              href={!data.hasStaff ? "/dashboard/professionals" : "/dashboard/services"}
              className="text-violet-700 underline"
            >
              {!data.hasStaff ? t("onboarding.testBooking.goToTeam") : t("onboarding.testBooking.goToServices")}
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={createTestBooking} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <label className="block">
              <span className="block text-xs text-slate-600 mb-1">{t("onboarding.testBooking.client")}</span>
              <input
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder={t("onboarding.testBooking.clientPlaceholder")}
                className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded"
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 mb-1">{t("onboarding.testBooking.service")}</span>
              <select
                value={apService}
                onChange={(e) => setApService(e.target.value)}
                className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded bg-white"
              >
                <option value="">{t("onboarding.testBooking.pickService")}</option>
                {services.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 mb-1">{t("onboarding.testBooking.date")}</span>
              <input
                type="date"
                // From today on the salon's clock (the server refuses past ones too).
                min={todayIn(data.timezone)}
                value={apDate}
                onChange={(e) => setApDate(e.target.value)}
                className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded"
              />
            </label>
            <label className="block">
              {/* The server stores it as the salon's wall-clock time, not the browser's. */}
              <span className="block text-xs text-slate-600 mb-1">
                {t("onboarding.testBooking.time", { timezone: data.timezone })}
              </span>
              <input
                type="time"
                value={apTime}
                onChange={(e) => setApTime(e.target.value)}
                className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded"
              />
            </label>
          </div>
          {submitError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded text-red-800 text-sm flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>{submitError}</span>
            </div>
          )}
          {outcome && (outcome.warning || outcome.lines.length > 0) && (
            <div
              className={`p-3 rounded text-sm flex items-start gap-2 border ${
                outcome.warning
                  ? "bg-amber-50 border-amber-200 text-amber-900"
                  : "bg-emerald-50 border-emerald-200 text-emerald-900"
              }`}
            >
              {outcome.warning ? (
                <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              ) : (
                <Check className="w-4 h-4 mt-0.5 flex-shrink-0" />
              )}
              <span>
                {outcome.warning ?? outcome.lines.join(" ")}{" "}
                {result?.saved?.appointment && (
                  <Link href="/dashboard/appointments" className="underline font-medium">
                    {t("onboarding.testBooking.seeCalendar")}
                  </Link>
                )}
              </span>
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-violet-600 text-white rounded-md hover:bg-violet-700 disabled:opacity-50"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              {t("onboarding.testBooking.create")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
