"use client";

import { useEffect, useState } from "react";
import { AlertCircle, BellRing, CheckCircle2, CircleSlash } from "lucide-react";
import apiClient, { AlertTestResult, MonitoringStatus, WatchRun } from "@/lib/api";
import { weeklyDate, weeklyTime } from "@/lib/console-weekly";
import { useTranslations } from "@/lib/use-translation";
import { useToast } from "@/components/ui/use-toast";

const when = (iso: string) => `${weeklyDate(iso)}, ${weeklyTime(iso)}`;

/**
 * What looks for faults on its own and when it last did, and a button that
 * sends a test alert. An alert that never comes looks the same whether all
 * is well or nobody is looking.
 */
export default function MonitoringPage() {
  const t = useTranslations();
  const { toast } = useToast();
  const [status, setStatus] = useState<MonitoringStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<AlertTestResult | null>(null);

  useEffect(() => {
    apiClient
      .getMonitoringStatus()
      .then(setStatus)
      .catch(() => setFailed(true));
  }, []);

  async function test() {
    setTesting(true);
    setResult(null);
    try {
      setResult(await apiClient.testAlerts());
    } catch (err) {
      toast({ title: t("saas.monitoring.test_failed"), description: (err as Error)?.message, variant: "destructive" });
    } finally {
      setTesting(false);
    }
  }

  if (failed) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-lg p-6 flex items-center gap-3 text-red-700">
        <AlertCircle className="w-5 h-5 shrink-0" aria-hidden="true" />
        {t("saas.monitoring.load_error")}
      </div>
    );
  }
  if (!status) return <div className="text-gray-500">…</div>;

  const lastRun = (run: WatchRun | null) =>
    !run
      ? t("saas.monitoring.never")
      : run.ok
        ? t("saas.monitoring.last_ok", { date: when(run.at) })
        : t("saas.monitoring.last_bad", { date: when(run.at), detail: run.detail ?? "" });

  const rows: Array<{ key: string; state: "ok" | "bad" | "off"; title: string; text: string }> = [
    {
      key: "tracker",
      state: status.errorTracker ? "ok" : "off",
      title: t("saas.monitoring.tracker"),
      text: status.errorTracker ? t("saas.monitoring.tracker_on") : t("saas.monitoring.tracker_off"),
    },
    {
      key: "sums",
      state: !status.sumsCheck.last ? "off" : status.sumsCheck.last.ok ? "ok" : "bad",
      title: t("saas.monitoring.sums"),
      text: lastRun(status.sumsCheck.last),
    },
    {
      key: "probe",
      state: !status.bookingProbe.salon || !status.bookingProbe.last ? "off" : status.bookingProbe.last.ok ? "ok" : "bad",
      title: t("saas.monitoring.probe"),
      text: status.bookingProbe.salon ? lastRun(status.bookingProbe.last) : t("saas.monitoring.probe_off"),
    },
  ];

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t("saas.monitoring.title")}</h1>
        <p className="text-gray-500 mt-1">{t("saas.monitoring.intro", { email: status.recipient })}</p>
      </div>

      <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
        {rows.map((r) => (
          <li key={r.key} className="flex items-start gap-3 p-5">
            {r.state === "ok" ? (
              <CheckCircle2 className="w-5 h-5 mt-0.5 shrink-0 text-green-600" aria-hidden="true" />
            ) : r.state === "bad" ? (
              <AlertCircle className="w-5 h-5 mt-0.5 shrink-0 text-red-600" aria-hidden="true" />
            ) : (
              <CircleSlash className="w-5 h-5 mt-0.5 shrink-0 text-gray-400" aria-hidden="true" />
            )}
            <div className="min-w-0">
              <p className="font-medium text-gray-900">{r.title}</p>
              <p className="text-sm text-gray-600 break-words">{r.text}</p>
            </div>
          </li>
        ))}
      </ul>

      <section className="bg-white border border-gray-200 rounded-xl p-6 space-y-3">
        <h2 className="text-lg font-semibold text-gray-900">{t("saas.monitoring.test_title")}</h2>
        <p className="text-sm text-gray-600">{t("saas.monitoring.test_body")}</p>
        <button
          type="button"
          onClick={test}
          disabled={testing}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          <BellRing className="w-4 h-4" aria-hidden="true" />
          {testing ? t("saas.monitoring.testing") : t("saas.monitoring.test_button")}
        </button>
        {result && (
          <div role="status" className="text-sm text-gray-700 space-y-1">
            <p>
              {result.emailSent
                ? t("saas.monitoring.email_sent", { email: result.recipient })
                : t("saas.monitoring.email_not_sent", { email: result.recipient })}
            </p>
            <p>
              {result.errorSent === null
                ? t("saas.monitoring.tracker_off")
                : result.errorSent
                  ? t("saas.monitoring.error_sent")
                  : t("saas.monitoring.error_not_sent")}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
