"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, Phone } from "lucide-react";
import apiClient from "@/lib/api";
import { formatDateEs } from "@/lib/saas-tenant";
import { dialable, type TrialCalls } from "@/lib/trial-calls";
import { useTranslations } from "@/lib/use-translation";

/** «Para llamar»: salons whose trial ended and that never paid. */
export default function SaasTrialCallsPage() {
  const t = useTranslations();
  const [data, setData] = useState<TrialCalls | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Empty until the server says which days it took: the last thirty.
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [range, setRange] = useState<{ from?: string; to?: string }>({});

  useEffect(() => {
    let current = true;
    apiClient
      .getTrialCalls(range)
      .then((d) => {
        if (!current) return;
        setData(d);
        setFrom(d.from);
        setTo(d.to);
        setError(null);
      })
      .catch((err) => current && setError(err instanceof Error ? err.message : ""));
    return () => {
      current = false;
    };
  }, [range]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t("saas.calls.title")}</h1>
        <p className="mt-1 text-gray-500">{t("saas.calls.subtitle")}</p>
      </div>

      <form
        className="flex flex-wrap items-end gap-3 rounded-lg border border-gray-200 bg-white p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setRange({ from: from || undefined, to: to || undefined });
        }}
      >
        <label className="text-sm text-gray-700">
          <span className="mb-1 block">{t("saas.calls.from")}</span>
          <input
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="text-sm text-gray-700">
          <span className="mb-1 block">{t("saas.calls.to")}</span>
          <input
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
        </label>
        <button type="submit" className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700">
          {t("saas.calls.apply")}
        </button>
        {data && <span className="ml-auto text-sm text-gray-500">{t("saas.calls.count", { count: data.salons.length })}</span>}
      </form>

      {error !== null && (
        <div role="alert" className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">
          <AlertCircle className="h-5 w-5 shrink-0" />
          {t("saas.calls.load_error")} {error}
        </div>
      )}

      {!data ? (
        error === null && <p className="text-sm text-gray-500">{t("saas.calls.loading")}</p>
      ) : data.salons.length === 0 ? (
        <p className="rounded-lg border border-gray-200 bg-white p-6 text-sm text-gray-500">{t("saas.calls.empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left text-gray-500">
                <th className="px-4 py-3 font-medium">{t("saas.calls.col_salon")}</th>
                <th className="px-4 py-3 font-medium">{t("saas.calls.col_phone")}</th>
                <th className="px-4 py-3 font-medium">{t("saas.calls.col_owner")}</th>
                <th className="px-4 py-3 font-medium">{t("saas.calls.col_ended")}</th>
                <th className="px-4 py-3 text-right font-medium">{t("saas.calls.col_appointments")}</th>
                <th className="px-4 py-3 text-right font-medium">{t("saas.calls.col_clients")}</th>
                <th className="px-4 py-3 font-medium">{t("saas.calls.col_last_login")}</th>
              </tr>
            </thead>
            <tbody>
              {data.salons.map((s) => {
                const dial = dialable(s.phone);
                return (
                  <tr key={s.id} className="border-b border-gray-100 align-top last:border-0">
                    <td className="px-4 py-3">
                      <Link href={`/saas/tenants/${s.id}`} className="font-medium text-indigo-700 hover:underline">
                        {s.name}
                      </Link>
                      {s.city && <span className="block text-xs text-gray-500">{s.city}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {dial ? (
                        <a href={`tel:${dial}`} className="inline-flex items-center gap-1.5 font-medium text-indigo-700 hover:underline">
                          <Phone className="h-4 w-4" />
                          {s.phone}
                        </a>
                      ) : (
                        <span className="text-gray-400">{s.phone || t("saas.calls.no_phone")}</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {s.owner?.name || "—"}
                      {s.owner?.email && <span className="block text-xs text-gray-500">{s.owner.email}</span>}
                      {s.noTips && <span className="mt-1 block text-xs text-amber-700">{t("saas.calls.no_tips")}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {formatDateEs(s.endedAt)}
                      {s.inGrace && <span className="block text-xs text-amber-700">{t("saas.calls.in_grace")}</span>}
                    </td>
                    <td className="px-4 py-3 text-right">{s.appointments}</td>
                    <td className="px-4 py-3 text-right">{s.clients}</td>
                    <td className="whitespace-nowrap px-4 py-3">{formatDateEs(s.owner?.lastLoginAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
