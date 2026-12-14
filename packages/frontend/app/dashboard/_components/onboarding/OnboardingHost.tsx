"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { getCurrentUser } from "@/lib/utils";
import {
  completionCardStep,
  onboardingSettled,
  overlayUncoveredRoute,
  showLinearOverlay,
} from "@/lib/onboarding-wizard";
import { decodeJwtToken, getToken } from "@/lib/api";
import { readOnlyNotice } from "@/lib/read-only-notice";
import { useTenantContext } from "@/hooks/useFeatureAccess";
import { useTranslations } from "@/lib/use-translation";
import { ONBOARDING_QUERY_KEY, useOnboardingState } from "./useOnboardingState";
import { OnboardingLinearOverlay } from "./OnboardingLinearOverlay";
import { OnboardingChecklistOrLoader } from "./OnboardingChecklist";
import { OnboardingCompletionCard } from "./OnboardingCompletionCard";

/**
 * Single host for both onboarding surfaces. Mounted in the dashboard layout.
 * Renders the linear overlay if the tenant hasn't finished the required
 * steps, and the checklist drawer otherwise.
 *
 * Only for those who set the salon up (owners, managers). A professional got
 * the full-screen "Vamos a configurar tu salón" over their agenda while the
 * owner had not finished it, with steps they are not allowed to save.
 *
 * The state is refreshed on each move to another page (a step done on that
 * page shows as done), not on a timer, and no longer once onboarding is
 * settled: wizard finished and checklist closed or empty.
 *
 * Two more surfaces (2026-12-09):
 * - the importer (reached from step 2) is not covered: a small bar at the
 *   bottom takes the salon back to the wizard instead;
 * - right after step 3 is saved in this browser session, the completion card
 *   (the booking link, how to share it, the test booking) shows once.
 */
export function OnboardingHost() {
  // Read after mount: the role comes from localStorage, absent on the server.
  const [setsUpSalon, setSetsUpSalon] = useState<boolean | null>(null);
  useEffect(() => {
    setSetsUpSalon(getCurrentUser()?.role !== "staff");
  }, []);

  // Impersonated by KiraRoom staff (the token says so): the overlay hid
  // their "Exit impersonation" banner. Read after mount, as the role.
  const [impersonating, setImpersonating] = useState(false);
  useEffect(() => {
    try {
      const token = getToken();
      const claims = token ? (decodeJwtToken(token) as { impersonatedBy?: string } | null) : null;
      setImpersonating(!!claims?.impersonatedBy);
    } catch {
      setImpersonating(false);
    }
  }, []);
  // Read-only salon (trial over, subscription cancelled or suspended).
  const tenantCtx = useTenantContext();
  const readOnly = readOnlyNotice(tenantCtx) !== null;

  const qc = useQueryClient();
  const { data, isLoading } = useOnboardingState({ enabled: setsUpSalon === true });
  const settled = onboardingSettled(data);

  const pathname = usePathname();
  const lastPath = useRef(pathname);
  const [completionOpen, setCompletionOpen] = useState(false);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    // A link in the completion card ("Ver la agenda") leaves it behind.
    setCompletionOpen(false);
    if (setsUpSalon && data && !settled) {
      qc.invalidateQueries({ queryKey: ONBOARDING_QUERY_KEY });
    }
  }, [pathname, setsUpSalon, data, settled, qc]);

  const linearSteps = data ? data.defs.filter((d) => d.group === "linear_required").length : 0;
  // Not while read-only (every save would fail, and the overlay hid the way
  // to Facturación: the read-only banner shows instead) nor while
  // impersonating (O3).
  const wizardPending =
    !!data &&
    showLinearOverlay({
      finishedAt: data.finishedAt,
      currentStep: data.currentStep,
      linearSteps,
      readOnly,
      impersonating,
    });

  // Pending seen, then finished: the card, once (never on a reload).
  const sawPending = useRef(false);
  const finishedAt = data?.finishedAt ?? null;
  useEffect(() => {
    if (!data) return;
    const next = completionCardStep(sawPending.current, { wizardPending, finishedAt });
    sawPending.current = next.sawPending;
    if (next.open) {
      setCompletionOpen(true);
      // The page under the overlay loaded before the wizard saved anything
      // (Inicio's «Primeros pasos», the contact-email notice...): reload
      // what it read, so the panel is current behind the card.
      void qc.invalidateQueries();
    }
  }, [data, wizardPending, finishedAt, qc]);

  if (!setsUpSalon || isLoading || !data) return null;

  const uncovered = wizardPending && overlayUncoveredRoute(pathname);

  return (
    <>
      {wizardPending && !uncovered && <OnboardingLinearOverlay />}
      {uncovered && <BackToWizardBar />}
      {completionOpen && (
        <OnboardingCompletionCard
          onClose={() => {
            setCompletionOpen(false);
            // What the card did (link shared, test booking) shows at once.
            void qc.invalidateQueries();
          }}
        />
      )}
      {/* Not over the wizard nor over the importer reached from it: one
          thing at a time until the salon is set up. */}
      {!wizardPending && <OnboardingChecklistOrLoader />}
    </>
  );
}

/**
 * On the importer, reached from the wizard: the way back to it. Bottom left,
 * clear of the copilot's button (bottom-6 right-6); the page gets room
 * underneath so the bar never hides its last buttons.
 */
function BackToWizardBar() {
  const t = useTranslations();
  useEffect(() => {
    const before = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "6rem";
    return () => {
      document.body.style.paddingBottom = before;
    };
  }, []);
  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 right-24 z-40 flex flex-col gap-2 rounded-xl border border-violet-200 bg-white p-3 shadow-lg sm:flex-row sm:items-center sm:justify-between md:left-1/2 md:right-auto md:w-[34rem] md:-translate-x-1/2"
    >
      <span className="text-sm text-slate-700">{t("onboarding.backToWizard.text")}</span>
      <Link
        href="/dashboard"
        className="inline-flex items-center justify-center gap-1.5 rounded-md bg-violet-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-violet-700"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        {t("onboarding.backToWizard.button")}
      </Link>
    </div>
  );
}
