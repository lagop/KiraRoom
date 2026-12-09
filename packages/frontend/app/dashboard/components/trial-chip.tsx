"use client";

import Link from "next/link";
import { Clock } from "lucide-react";
import { useTenantContext } from "@/hooks/useFeatureAccess";
import { useTranslations } from "@/lib/use-translation";
import { trialChip, trialChipKey } from "@/lib/trial-countdown";

/**
 * The header's small trial countdown: "Prueba: quedan N días" or "Prueba:
 * último día", for the owner and admins during the trial, counted on the
 * salon's calendar. Neutral, amber in the last 3 days. The owner's links to
 * Facturación; an admin's is plain text (Facturación is the owner's). The
 * trial banner below the header, with its call to action, stays for the
 * last 7 days and counts the same days.
 */
export function TrialChip({ role }: { role: string | null | undefined }) {
  const t = useTranslations();
  const ctx = useTenantContext();
  const chip = trialChip({
    role,
    confirmed: ctx.confirmed,
    subscriptionStatus: ctx.subscriptionStatus,
    inTrial: ctx.inTrial,
    trialEnd: ctx.trialEnd,
    subscribed: ctx.subscribed,
    timezone: ctx.timezone,
    now: new Date(),
  });
  if (!chip) return null;

  const label = t(trialChipKey(chip.days), { days: chip.days });
  const className = `hidden sm:inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium ${
    chip.tone === "amber"
      ? "border-amber-200 bg-amber-50 text-amber-800"
      : "border-gray-200 bg-gray-50 text-gray-600"
  } ${chip.link ? (chip.tone === "amber" ? "hover:bg-amber-100" : "hover:bg-gray-100") : ""}`;
  const content = (
    <>
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </>
  );
  return chip.link ? (
    <Link href="/dashboard/billing" className={className} title={t("trialChip.title")}>
      {content}
    </Link>
  ) : (
    <span className={className}>
      {content}
    </span>
  );
}
