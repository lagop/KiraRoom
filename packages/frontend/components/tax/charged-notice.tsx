"use client";

import Link from "next/link";
import { formatMoneyCents } from "@kira/shared";
import { useTranslations } from "@/lib/use-translation";
import { chargedState, type ChargedVsInvoiced } from "@/lib/charged-vs-invoiced";

/** Beside a quarterly draft: how much was charged that quarter with no invoice, which the draft leaves out. */
export function ChargedNotice({ charged }: { charged: ChargedVsInvoiced | null | undefined }) {
  const t = useTranslations();
  const state = chargedState(charged);
  if (!charged || state === "none") return null;

  const figures = {
    charged: formatMoneyCents(charged.chargedCents),
    invoiced: formatMoneyCents(charged.invoicedCents),
    amount: formatMoneyCents(Math.abs(charged.differenceCents)),
  };
  if (state === "external") {
    return (
      <div data-test="charged-notice" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <p className="font-semibold">{t("accounting.charged.externalTitle")}</p>
        <p className="mt-1">{t("accounting.charged.externalBody", figures)}</p>
        <p className="mt-2 text-xs">{t("accounting.charged.howCounted")}</p>
      </div>
    );
  }
  if (state === "match") {
    return (
      <p data-test="charged-notice" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">
        {t("accounting.charged.match", figures)}
      </p>
    );
  }
  const missing = state === "missing";
  return (
    <div
      data-test="charged-notice"
      className={`rounded-lg border p-3 text-sm ${
        missing ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-800"
      }`}
    >
      <p className="font-semibold">
        {missing ? t("accounting.charged.missingTitle", figures) : t("accounting.charged.overTitle", figures)}
      </p>
      <dl className="mt-2 max-w-xs space-y-0.5">
        <div className="flex justify-between gap-4">
          <dt>{t("accounting.charged.charged")}</dt>
          <dd className="font-medium">{figures.charged}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>{t("accounting.charged.invoiced")}</dt>
          <dd className="font-medium">{figures.invoiced}</dd>
        </div>
      </dl>
      <p className="mt-2">
        {missing ? t("accounting.charged.missingBody") : t("accounting.charged.overBody")}
      </p>
      {missing && !charged.autoInvoiceAppointments && (
        <p className="mt-2">
          {t("accounting.charged.autoOff")}{" "}
          <Link href="/dashboard/settings/fiscal#factura-automatica" className="font-medium underline">
            {t("accounting.charged.autoLink")}
          </Link>
        </p>
      )}
      <p className="mt-2 text-xs">{t("accounting.charged.howCounted")}</p>
    </div>
  );
}
