"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Copy, Gift, MessageCircle } from "lucide-react";
import apiClient from "@/lib/api";
import { useTranslations } from "@/lib/use-translation";
import { getCurrentUser } from "@/lib/utils";
import { isOwner } from "@/lib/dashboard-nav";
import { formatSubscriptionAmount } from "@/lib/billing-plan";
import type { MyReferral } from "@/lib/referral";

const card = "rounded-xl border border-gray-200 bg-white p-5";

/** «Recomienda un salón»: the owner's link; a free month for each when the other salon stays. */
export default function RecommendPage() {
  const t = useTranslations();
  const [info, setInfo] = useState<MyReferral | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "owner-only">("loading");
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOwner(getCurrentUser()?.role)) {
      setState("owner-only");
      return;
    }
    apiClient
      .getMyReferral()
      .then((r) => {
        setInfo(r);
        setState("ready");
      })
      .catch(() => setState("error"));
  }, []);

  if (state === "loading") return <p className="text-sm text-gray-500">{t("recommend.loading")}</p>;
  if (state === "owner-only") return <p className="text-sm text-gray-600">{t("recommend.ownerOnly")}</p>;
  if (!info) return <p className="text-sm text-red-700">{t("recommend.loadError")}</p>;

  const month = formatSubscriptionAmount(info.monthCents, null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(info.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // No permission to write: the link stays selected for her to copy.
      input.current?.select();
    }
  };
  const figures = [
    { label: t("recommend.signedUp"), value: info.signedUp },
    { label: t("recommend.paying"), value: info.paying },
    { label: t("recommend.monthsEarned"), value: info.monthsEarned },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t("recommend.title")}</h1>
        <p className="mt-1 text-sm text-gray-600">{t("recommend.intro")}</p>
      </div>

      {!info.earnsNow && (
        <div role="status" className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {t("recommend.noPlan")}{" "}
          <Link href="/dashboard/billing" className="font-medium underline">
            {t("recommend.noPlanLink")}
          </Link>
        </div>
      )}

      <section className={card}>
        <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
          <Gift className="h-4 w-4 text-violet-700" aria-hidden="true" /> {t("recommend.linkTitle")}
        </h2>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            ref={input}
            readOnly
            value={info.url}
            aria-label={t("recommend.linkTitle")}
            className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800"
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={copy}
              className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-3 py-2 text-sm font-medium text-white hover:bg-violet-800"
            >
              {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              {t(copied ? "recommend.copied" : "recommend.copy")}
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(t("recommend.whatsappText", { url: info.url }))}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" /> {t("recommend.whatsapp")}
            </a>
          </div>
        </div>
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold text-gray-900">{t("recommend.resultsTitle")}</h2>
        <dl className="mt-3 grid gap-3 sm:grid-cols-3">
          {figures.map((f) => (
            <div key={f.label} className="rounded-lg border border-gray-200 p-3">
              <dt className="text-sm text-gray-500">{f.label}</dt>
              <dd className="mt-1 text-xl font-bold text-gray-900">{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold text-gray-900">{t("recommend.howTitle")}</h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-gray-600">
          <li>{t("recommend.how1")}</li>
          <li>{t("recommend.how2", { amount: month })}</li>
          <li>{t("recommend.how3")}</li>
          <li>{t("recommend.how4", { max: info.maxPerYear })}</li>
          <li>{t("recommend.how5")}</li>
        </ul>
      </section>
    </div>
  );
}
