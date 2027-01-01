"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Lock, Sparkles } from "lucide-react";
import { upgradeHeadline } from "../../../lib/plan-context";
import { canManageBilling, readOnlyNotice } from "../../../lib/read-only-notice";
import { getCurrentUser } from "../../../lib/utils";
import {
  FEATURE_MIN_PLAN,
  FeatureKey,
  PARKED_FEATURE_KEYS,
  PLAN_LABELS,
  PLAN_PRICE_EUR,
  PlanId,
} from "../../lib/plans";
import { useTenantContext } from "../../hooks/useFeatureAccess";
import { useTranslations } from "@/lib/use-translation";
import { RichText } from "@/components/rich-text";

interface UpgradeCTAProps {
  feature: FeatureKey;
  plan: PlanId;
  inTrial: boolean;
  /** Override the destination (e.g. when used inside a settings tab). */
  href?: string;
  /**
   * The salon is read-only (cancelled or suspended): the feature is locked
   * because of that, not because of the plan, and the card says so (B13).
   * Without it, a cancelled Pro salon got an empty page: its plan "already
   * includes" the feature, so there was no upgrade to offer.
   */
  readOnly?: { status: string; readOnlyUntil: string | null } | null;
}

/**
 * Inline upsell card shown by `<PlanGate>` (or manually) when the current
 * plan doesn't include a feature. Always links to the billing page where the
 * tenant can upgrade.
 *
 * Parked features (api_access, white_label, custom_branding) are unchanged
 * in the plan matrix but intentionally not offered commercially
 * (rev 3 §4.9). We render no CTA for them so they never surface in the UI.
 */
export function UpgradeCTA({
  feature,
  plan,
  inTrial,
  href = "/dashboard/billing",
  readOnly = null,
}: UpgradeCTAProps) {
  const t = useTranslations();
  if (PARKED_FEATURE_KEYS.has(feature)) {
    return null;
  }
  if (readOnly) {
    return <ReadOnlyFeatureNotice feature={feature} {...readOnly} />;
  }

  const requiredPlan = FEATURE_MIN_PLAN[feature];
  const alreadyIn = isPlanAtLeast(plan, requiredPlan);
  const price = PLAN_PRICE_EUR[requiredPlan];

  if (alreadyIn) {
    // Feature really is enabled, this CTA should not be visible.
    return null;
  }

  // In the trial (Pro) what is missing is an Empresa feature (B13).
  const headline = upgradeHeadline(PLAN_LABELS[requiredPlan], inTrial, requiredPlan, t);

  return (
    <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50/60 p-6 text-center">
      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-violet-100 text-violet-700">
        <Lock className="h-5 w-5" />
      </div>
      <h3 className="text-base font-semibold text-gray-900">
        {humanizeFeature(feature, t)}
      </h3>
      <p className="mt-1 text-sm text-gray-600">{headline}.</p>
      <p className="mt-1 text-xs text-gray-500">
        <RichText
          text={t("upgradeCta.fromPrice")}
          params={{ price }}
          marks={{ b: (c) => <span className="font-semibold">{c}</span> }}
        />{" "}
        {/* Empresa is priced per location and works from one. */}
        {requiredPlan === "empresa" && t("upgradeCta.perLocation")}
      </p>
      <Link
        href={href}
        className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-violet-700"
      >
        <Sparkles className="h-4 w-4" />
        {plan === "esencial" ? t("upgradeCta.upgrade") : t("upgradeCta.manage")}
      </Link>
    </div>
  );
}

/** The locked feature of a read-only salon, with the way to Facturación for the owner. */
function ReadOnlyFeatureNotice({
  feature,
  status,
  readOnlyUntil,
}: {
  feature: FeatureKey;
  status: string;
  readOnlyUntil: string | null;
}) {
  const t = useTranslations();
  const ctx = useTenantContext();
  // Read after mount (localStorage): only the owner can choose a plan.
  const [role, setRole] = useState<string | null | undefined>(undefined);
  useEffect(() => setRole(getCurrentUser()?.role ?? null), []);
  const notice = readOnlyNotice({
    confirmed: true,
    subscriptionStatus: status,
    readOnlyUntil,
    neverContracted: ctx.neverContracted,
    timezone: ctx.timezone,
    canManageBilling: canManageBilling(role),
  }, t);
  if (!notice) return null;
  return (
    <div className="rounded-lg border border-dashed border-red-200 bg-red-50/60 p-6 text-center">
      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-red-100 text-red-700">
        <Lock className="h-5 w-5" />
      </div>
      <h3 className="text-base font-semibold text-gray-900">{humanizeFeature(feature, t)}</h3>
      <p className="mt-1 text-sm font-medium text-red-900">{notice.title}</p>
      <p className="mt-1 text-sm text-gray-600">{notice.body}</p>
      {notice.cta && (
        <Link
          href="/dashboard/billing"
          className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-red-700 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-red-800"
        >
          {notice.cta}
        </Link>
      )}
    </div>
  );
}

function isPlanAtLeast(current: PlanId, required: PlanId): boolean {
  const order: PlanId[] = ["esencial", "pro", "empresa"];
  return order.indexOf(current) >= order.indexOf(required);
}

export function humanizeFeature(feature: FeatureKey, t: (key: string) => string): string {
  const map: Record<FeatureKey, string> = {
    whatsapp_notifications: "upgradeCta.features.whatsapp_notifications",
    sms_notifications: "upgradeCta.features.sms_notifications",
    email_marketing: "upgradeCta.features.email_marketing",
    whatsapp_marketing: "upgradeCta.features.whatsapp_marketing",
    virtual_receptionist: "upgradeCta.features.virtual_receptionist",
    // These five existed in the backend matrix and were missing here, so the
    // CTA had no label for them. Surfaced by unifying FeatureKey in
    // @kira/shared -- exactly the drift that unification is for.
    virtual_receptionist_advanced: "upgradeCta.features.virtual_receptionist_advanced",
    multichannel: "upgradeCta.features.multichannel",
    google_reviews_auto: "upgradeCta.features.google_reviews_auto",
    copilot_read: "upgradeCta.features.copilot_read",
    copilot_write: "upgradeCta.features.copilot_write",
    copilot_voice: "upgradeCta.features.copilot_voice",
    loyalty: "upgradeCta.features.loyalty",
    promotions: "upgradeCta.features.promotions",
    gift_cards: "upgradeCta.features.gift_cards",
    wallet: "upgradeCta.features.wallet",
    commissions: "upgradeCta.features.commissions",
    multi_location: "upgradeCta.features.multi_location",
    agenda_shifts: "upgradeCta.features.agenda_shifts",
    consolidated_reports: "upgradeCta.features.consolidated_reports",
    advanced_analytics: "upgradeCta.features.advanced_analytics",
    // Parked features are never surfaced via this CTA, but the map is kept
    // typed-exhaustive so the key list locks in sync with `FeatureKey`.
    api_access: "upgradeCta.features.api_access",
    white_label: "upgradeCta.features.white_label",
    custom_branding: "upgradeCta.features.custom_branding",
    web_domain: "upgradeCta.features.web_domain",
  };
  return map[feature] ? t(map[feature]) : feature;
}
