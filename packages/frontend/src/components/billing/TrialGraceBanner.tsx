"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { useTenantContext } from "../../hooks/useFeatureAccess";
import { getCurrentUser } from "@/lib/utils";
import { trialGraceNotice } from "@/lib/trial-grace";
import { useTranslations } from "@/lib/use-translation";

/**
 * Across the dashboard, Facturación included, during the margin after the
 * trial (TRIAL_GRACE_DAYS): the trial is over, everything still works, and
 * the date after which the account goes read-only. Not dismissable. The
 * owner gets the button; an admin is asked to tell the salon's management;
 * staff see nothing. The rule and the texts are in lib/trial-grace.ts.
 */
export function TrialGraceBanner() {
  const ctx = useTenantContext();
  const t = useTranslations();
  // Read after mount (localStorage).
  const [role, setRole] = useState<string | null | undefined>(undefined);
  useEffect(() => setRole(getCurrentUser()?.role ?? null), []);
  const notice = trialGraceNotice({
    role,
    confirmed: ctx.confirmed,
    subscriptionStatus: ctx.subscriptionStatus,
    trialEnd: ctx.trialEnd,
    subscribed: ctx.subscribed,
    timezone: ctx.timezone,
    now: new Date(),
  }, t);
  if (!notice) return null;

  return (
    <div
      role="status"
      className="flex flex-col gap-2 border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 sm:flex-row sm:items-center sm:justify-between sm:px-6"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-red-700" aria-hidden="true" />
        <p>{notice.text}</p>
      </div>
      {notice.cta && (
        <Link
          href="/dashboard/billing"
          className="self-start whitespace-nowrap rounded-md bg-red-700 px-3 py-1.5 font-medium text-white hover:bg-red-800 sm:self-auto"
        >
          {notice.cta}
        </Link>
      )}
    </div>
  );
}
