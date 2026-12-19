"use client";

import { ReactNode, useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, Check } from "lucide-react";
import apiClient from "@/lib/api";
import { useTranslations } from "@/lib/use-translation";
import { weeklyDate } from "@/lib/console-weekly";
import {
  ACTIVATION_STEPS,
  ActivationFunnel,
  channelLabel,
  formatSinceSignup,
  formatStepCount,
  recentTotals,
  weekLabel,
} from "@/lib/console-activation";

/** «Activación»: signup → wizard → link → first appointment → first online booking → paid. */
export default function SaasActivationPage() {
  const t = useTranslations();
  const [funnel, setFunnel] = useState<ActivationFunnel | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    apiClient
      .getPlatformActivation()
      .then((f) => setFunnel(f))
      .catch(() => setError(true));
  }, []);

  if (error) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-lg p-6 flex items-center gap-3 text-red-700">
        <AlertCircle className="w-5 h-5 shrink-0" />
        {t("saas.activation.load_error")}
      </div>
    );
  }
  if (!funnel) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="animate-spin w-12 h-12 border-4 border-slate-800 border-t-transparent rounded-full"></div>
      </div>
    );
  }

  const stepLabel = (step: string) => t(`saas.activation.step_${step}`);
  const statusLabel = (status: string) => {
    const key = `saas.console.status_${status}`;
    const label = t(key);
    return label === key ? status : label;
  };
  const totals = recentTotals(funnel.recent);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t("saas.activation.title")}</h1>
        <p className="text-gray-500 mt-1">{t("saas.activation.subtitle")}</p>
      </div>

      <Section title={t("saas.activation.medians_title")} hint={t("saas.activation.medians_hint")}>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
          {ACTIVATION_STEPS.map((step) => (
            <div key={step} className="rounded-lg border border-gray-200 p-3">
              <div className="text-sm text-gray-500">{stepLabel(step)}</div>
              <div className="text-xl font-bold text-gray-900 mt-1">{formatSinceSignup(funnel.medians[step].hours)}</div>
              <div className="text-xs text-gray-400 mt-1">
                {t("saas.activation.median_reached", { count: funnel.medians[step].reached })}
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title={t("saas.activation.cohorts_title")} hint={t("saas.activation.cohorts_hint")}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500 border-b border-gray-200">
                <th className="py-2 pr-4 font-medium">{t("saas.activation.col_week")}</th>
                <th className="py-2 pr-4 font-medium text-right">{t("saas.activation.col_signups")}</th>
                {ACTIVATION_STEPS.map((step) => (
                  <th key={step} className="py-2 pr-4 font-medium text-right">
                    {stepLabel(step)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {funnel.cohorts.map((c) => (
                <tr key={c.week} className="border-b border-gray-100">
                  <td className="py-2 pr-4 whitespace-nowrap" title={c.week}>
                    {weekLabel(c.firstDay)}
                  </td>
                  <td className="py-2 pr-4 text-right font-medium">{c.signups}</td>
                  {ACTIVATION_STEPS.map((step) => (
                    <td key={step} className={`py-2 pr-4 text-right whitespace-nowrap ${c.signups === 0 ? "text-gray-300" : ""}`}>
                      {formatStepCount(c.steps[step])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={t("saas.activation.channels_title")} hint={t("saas.activation.channels_hint")}>
        {funnel.channels.length === 0 ? (
          <p className="text-sm text-gray-400">{t("saas.activation.recent_empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-gray-500 border-b border-gray-200">
                  <th className="py-2 pr-4 font-medium">{t("saas.activation.col_channel")}</th>
                  <th className="py-2 pr-4 font-medium text-right">{t("saas.activation.col_signups")}</th>
                  {ACTIVATION_STEPS.map((step) => (
                    <th key={step} className="py-2 pr-4 font-medium text-right">
                      {stepLabel(step)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {funnel.channels.map((c) => (
                  <tr key={c.channel} className="border-b border-gray-100">
                    <td className="py-2 pr-4 whitespace-nowrap">{channelLabel(c.channel, t)}</td>
                    <td className="py-2 pr-4 text-right font-medium">{c.signups}</td>
                    {ACTIVATION_STEPS.map((step) => (
                      <td key={step} className="py-2 pr-4 text-right whitespace-nowrap">
                        {formatStepCount(c.steps[step])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {funnel.leads && (
        <Section title={t("saas.activation.leads_title")} hint={t("saas.activation.leads_hint")}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {(["total", "confirmed", "signedUp", "unsubscribed"] as const).map((k) => (
              <div key={k} className="rounded-lg border border-gray-200 p-3">
                <div className="text-sm text-gray-500">{t(`saas.activation.leads_${k}`)}</div>
                <div className="text-xl font-bold text-gray-900 mt-1">{funnel.leads![k]}</div>
              </div>
            ))}
          </div>
          {funnel.leads.byPage.length > 0 && (
            <div className="overflow-x-auto mt-4">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="text-left text-gray-500 border-b border-gray-200">
                    <th className="py-2 pr-4 font-medium">{t("saas.activation.leads_col_page")}</th>
                    <th className="py-2 pr-4 font-medium text-right">{t("saas.activation.leads_total")}</th>
                    <th className="py-2 pr-4 font-medium text-right">{t("saas.activation.leads_confirmed")}</th>
                  </tr>
                </thead>
                <tbody>
                  {funnel.leads.byPage.slice(0, 20).map((p) => (
                    <tr key={p.page} className="border-b border-gray-100">
                      <td className="py-2 pr-4">{p.page}</td>
                      <td className="py-2 pr-4 text-right">{p.total}</td>
                      <td className="py-2 pr-4 text-right">{p.confirmed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      <Section title={`${t("saas.activation.recent_title")} (${funnel.recent.length})`}>
        {funnel.recent.length === 0 ? (
          <p className="text-sm text-gray-400">{t("saas.activation.recent_empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-gray-500 border-b border-gray-200">
                  <th className="py-2 pr-4 font-medium">{t("saas.activation.col_salon")}</th>
                  <th className="py-2 pr-4 font-medium">{t("saas.activation.col_channel")}</th>
                  <th className="py-2 pr-4 font-medium">{t("saas.activation.col_signed_up")}</th>
                  <th className="py-2 pr-4 font-medium text-right">{t("saas.activation.col_days")}</th>
                  <th className="py-2 pr-4 font-medium">{t("saas.activation.col_last_login")}</th>
                  {ACTIVATION_STEPS.map((step) => (
                    <th key={step} className="py-2 pr-4 font-medium text-center">
                      {stepLabel(step)}
                    </th>
                  ))}
                  <th className="py-2 font-medium">{t("saas.activation.col_status")}</th>
                </tr>
              </thead>
              <tbody>
                {funnel.recent.map((r) => (
                  <tr key={r.id} className="border-b border-gray-100">
                    <td className="py-2 pr-4">
                      <Link href={`/saas/tenants/${r.id}`} className="font-medium text-indigo-700 hover:underline">
                        {r.name}
                      </Link>
                    </td>
                    <td className="py-2 pr-4 whitespace-nowrap">{channelLabel(r.channel, t)}</td>
                    <td className="py-2 pr-4 whitespace-nowrap">{weeklyDate(r.createdAt)}</td>
                    <td className="py-2 pr-4 text-right">{r.daysSinceSignup}</td>
                    <td className="py-2 pr-4 whitespace-nowrap">
                      {r.lastLoginAt ? weeklyDate(r.lastLoginAt) : <span className="text-gray-400">{t("saas.activation.never")}</span>}
                    </td>
                    {ACTIVATION_STEPS.map((step) => (
                      <td key={step} className="py-2 pr-4 text-center">
                        {r.steps[step] ? (
                          <span title={weeklyDate(r.steps[step])} className="inline-flex text-emerald-600">
                            <Check className="w-4 h-4" aria-label={weeklyDate(r.steps[step])} />
                          </span>
                        ) : (
                          <span className="text-gray-300">—</span>
                        )}
                      </td>
                    ))}
                    <td className="py-2 whitespace-nowrap text-gray-600">{statusLabel(r.subscriptionStatus)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className="py-2 pr-4" colSpan={5}>
                    {t("saas.activation.recent_total")}
                  </td>
                  {ACTIVATION_STEPS.map((step) => (
                    <td key={step} className="py-2 pr-4 text-center">
                      {totals[step]}
                    </td>
                  ))}
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <div className="space-y-1">
        <p className="text-xs text-gray-500">{t("saas.activation.definitions")}</p>
        <p className="text-xs text-gray-400">{t("saas.activation.excluded_note")}</p>
      </div>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="bg-white rounded-xl border border-gray-200 p-6">
      <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
      {hint && <p className="text-sm text-gray-500 mt-1">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}
