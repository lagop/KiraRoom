"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Wallet } from "lucide-react";
import { useTranslations } from "@/lib/use-translation";
import apiClient, { Modelo130Income } from "@/lib/api";
import { modelo130Deadline, modelo130Rows } from "@/lib/modelo-130";
import { lastClosedQuarter } from "@/lib/modelo-420";

/**
 * "Ingresos para tu modelo 130": for a salon run by an autónomo (NIF or NIE;
 * a company files no 130), the income from her invoices per quarter and
 * from 1 January, without the tax and with the rectificativas subtracted.
 * KiraRoom does not prepare the 130 itself: the expenses and the return are
 * the gestor's. Hidden for a salon with a CIF.
 */
export function Modelo130IncomeCard() {
  const t = useTranslations();
  // The load effect runs on a year change only; it reads the latest t.
  const tRef = useRef(t);
  tRef.current = t;
  const initial = lastClosedQuarter();
  const [year, setYear] = useState(initial.year);
  const [income, setIncome] = useState<Modelo130Income | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiClient
      .getModelo130Income(year)
      .then((r) => live && setIncome(r))
      .catch((err) => {
        if (!live) return;
        // Staff: the figures are the owner's and admins' (403); no card.
        if ((err as { status?: number })?.status === 403) {
          setIncome({ applies: false, year, taxIdType: null, quarters: [], note: '' });
          return;
        }
        setIncome(null);
        setError(err instanceof Error ? err.message : tRef.current("accounting.taxModels.m130.loadFailed"));
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [year]);

  // A company (CIF), or no NIF yet: no 130 to prepare.
  if (income && !income.applies) return null;
  // Nothing until the first answer.
  if (!income && !error) return null;

  const thisYear = new Date().getFullYear();
  const years = [thisYear, thisYear - 1, thisYear - 2];
  const rows = income ? modelo130Rows(income) : [];

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
        <Wallet className="h-4 w-4 text-purple-600" /> {t("accounting.taxModels.m130.title")}
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        {t("accounting.taxModels.m130.intro")}
      </p>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="text-sm text-gray-700">
          {t("accounting.taxModels.year")}
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="mt-1 block rounded-md border border-gray-300 px-3 py-1.5 text-sm"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        {loading && <Loader2 className="mb-2 h-4 w-4 animate-spin text-gray-400" aria-label={t("accounting.taxModels.loading")} />}
      </div>

      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      {income?.externalInvoicing && (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {t("accounting.charged.externalIncome")}
        </p>
      )}

      {rows.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[460px] text-sm">
            <thead className="text-xs text-gray-500">
              <tr>
                <th className="text-left font-medium">{t("accounting.taxModels.quarter")}</th>
                <th className="text-right font-medium">{t("accounting.taxModels.m130.invoiced")}</th>
                <th className="text-right font-medium">{t("accounting.taxModels.m130.rectified")}</th>
                <th className="text-right font-medium">{t("accounting.taxModels.m130.income")}</th>
                <th className="text-right font-medium">{t("accounting.taxModels.m130.cumulative")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.quarter} className="border-t border-gray-100">
                  <td className="py-1.5">{r.quarter}</td>
                  <td className="py-1.5 text-right">{r.invoiced}</td>
                  <td className="py-1.5 text-right">{r.rectified}</td>
                  <td className="py-1.5 text-right">{r.income}</td>
                  <td className="py-1.5 text-right font-medium">{r.cumulative}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-3 text-xs text-gray-500">
        {t("accounting.taxModels.m130.deadline", {
          quarter: initial.quarter,
          year: initial.year,
          date: modelo130Deadline(initial.year, initial.quarter),
        })}
      </p>
      <p className="mt-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
        {income?.note ?? t("accounting.taxModels.m130.gestorNote")} {t("accounting.taxModels.m130.onlyKiraRoom")}
      </p>
    </section>
  );
}
