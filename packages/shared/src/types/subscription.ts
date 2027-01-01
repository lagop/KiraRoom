// Single source of truth for the SaaS plan catalog (rev 3).
//
// Backend imports these for the SaaS service plan prices and the
// schema enum. Frontend imports them to render plan badges, the
// pricing cards on the marketing landing, and the SaaS tenants
// page. Previously scattered across:
//   - packages/backend/src/saas/saas.constants.ts (PLAN_PRICES)
//   - packages/backend/src/saas/saas.service.ts (legacyMap inline)
//   - packages/backend/src/payments/services/subscriptions.service.ts
//     (REV3_PLANS, LEGACY_TO_REV3, PlanId type)
//   - packages/shared/src/utils/constants.ts (legacy SUBSCRIPTION_PLANS)
//   - packages/frontend/app/saas/tenants/page.tsx (color map)
//   - packages/frontend/app/saas/tenants/[id]/edit/page.tsx (option list)

/** Canonical plan identifiers (rev 3). Persisted to the DB. */
export const PLAN_IDS = ['esencial', 'pro', 'empresa'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

/**
 * Plan prices in EUR / month. Single source of truth.
 *
 * These were 29 / 59 / 119 -- an earlier pricing revision -- while the
 * catalogue the customer actually pays from (`SubscriptionsService.plans`)
 * and the marketing site both said 49 / 79 / 149. That was not only a
 * display bug: `SaaSService.getOverview()` computes MRR from this map, so
 * the platform's own revenue figure under-reported by about 40%.
 *
 * `empresa` is per location; a tenant's bill is this times its location
 * count.
 */
export const PLAN_PRICES: Readonly<Record<PlanId, number>> = {
  esencial: 49,
  pro: 79,
  empresa: 149,
};

/**
 * Map every legacy plan alias to its canonical rev 3 equivalent. Used
 * by the auth and SaaS tenant-creation paths to silently accept
 * existing tenants + Stripe webhooks that were created under the
 * pre-rev-3 plan names. New code should write canonical names only.
 */
export const LEGACY_PLAN_ALIASES: Readonly<Record<string, PlanId>> = {
  basic: 'esencial',
  professional: 'pro',
  advanced: 'empresa',
  enterprise: 'empresa',
};

/**
 * Tailwind color tokens per plan, used by the SaaS tenants badge.
 *
 * Covers both canonical rev-3 plan ids (esencial / pro / empresa) and
 * legacy aliases (basic / professional / advanced / enterprise) so
 * the SaaS admin badge stays consistent across the rev-3 migration.
 * `frontend/app/saas/tenants/page.tsx` getPlanBadge() looks up by the
 * raw `tenant.plan` string without normalization, so the lookup map
 * needs both naming schemes. A plain Record<string, string> would
 * lose the canonical PlanId type at the call site.
 */
export const PLAN_BADGE_CLASSES: Readonly<Record<string, string>> = {
  // Canonical rev-3 plan ids.
  esencial: 'bg-slate-100 text-slate-800',
  pro: 'bg-blue-100 text-blue-800',
  empresa: 'bg-purple-100 text-purple-800',
  // Legacy aliases (pre-rev-3). Colors mirror the canonical mapping.
  basic: 'bg-slate-100 text-slate-800',
  professional: 'bg-blue-100 text-blue-800',
  advanced: 'bg-purple-100 text-purple-800',
  enterprise: 'bg-purple-100 text-purple-800',
  // Operational states shown by the SaaS admin UI.
  trial: 'bg-emerald-100 text-emerald-800',
  cancelled: 'bg-red-100 text-red-800',
};

/** Spanish labels (rev 3). English is in the i18n message files. */
export const PLAN_LABELS_ES: Readonly<Record<PlanId, string>> = {
  esencial: 'Esencial',
  pro: 'Pro',
  empresa: 'Empresa',
};

/**
 * Normalize any user-supplied plan identifier (including legacy aliases)
 * to a canonical PlanId. Unknown / empty input defaults to "esencial".
 */
export function normalizePlan(input?: string | null): PlanId {
  if (!input) return 'esencial';
  const aliased = LEGACY_PLAN_ALIASES[input];
  if (aliased) return aliased;
  if ((PLAN_IDS as readonly string[]).includes(input)) {
    return input as PlanId;
  }
  return 'esencial';
}

/** True iff the plan is a known canonical PlanId. */
export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && (PLAN_IDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
//  Plan ↔ feature matrix
// ---------------------------------------------------------------------------
//
// This lived in four places that disagreed with each other: the backend
// (`SubscriptionsService.PLAN_MATRIX`), the frontend (`src/lib/plans.ts`),
// `docs/billing-plans-rev3.md` and `marketing/src/data/planMatrix.json` --
// each file declaring itself the single source of truth. The frontend copy
// still had `virtual_receptionist` as Pro-only after it moved to Esencial,
// and knew nothing about `multichannel` or the Copilot keys, so it showed
// "upgrade to Pro" for features the tenant already had.
//
// Both sides now import from here. The marketing JSON cannot import
// TypeScript, so a drift test asserts it matches instead.

/** Every gated capability in the product. */
export const FEATURE_KEYS = [
  'whatsapp_notifications',
  'sms_notifications',
  'email_marketing',
  // WhatsApp promotions (campaigns) from the salon's number: Pro and up.
  // Appointment notices and review requests by WhatsApp are utility
  // messages under whatsapp_notifications, in every plan.
  'whatsapp_marketing',
  'virtual_receptionist',
  'virtual_receptionist_advanced',
  'multichannel',
  'google_reviews_auto',
  'loyalty',
  'promotions',
  'gift_cards',
  'wallet',
  'commissions',
  'multi_location',
  'agenda_shifts',
  'consolidated_reports',
  'advanced_analytics',
  'copilot_read',
  'copilot_write',
  // Add-on, in no plan: «Copiloto por voz» (it needs copilot_read too).
  'copilot_voice',
  // Built but not sold. Filtered out of every public catalogue and UI.
  'api_access',
  'white_label',
  'custom_branding',
  // Add-on, not a plan feature: read from Tenant.addons.
  'web_domain',
] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

/** Keys that exist in the matrix but are never offered commercially. */
export const PARKED_FEATURE_KEYS: ReadonlySet<FeatureKey> = new Set<FeatureKey>([
  'api_access',
  'white_label',
  'custom_branding',
]);

const ESENCIAL_FEATURES: ReadonlyArray<FeatureKey> = [
  'whatsapp_notifications',
  // Fiscal Spain (Verifactu / TicketBAI) is intentionally ungated: it is
  // the entry hook, not an upgrade driver. See billing-plans-rev3 §13.
  'virtual_receptionist',
];

const PRO_FEATURES: ReadonlyArray<FeatureKey> = [
  ...ESENCIAL_FEATURES,
  'sms_notifications',
  'email_marketing',
  'whatsapp_marketing',
  'virtual_receptionist_advanced',
  'multichannel',
  'loyalty',
  'promotions',
  'gift_cards',
  'wallet',
  'commissions',
  'advanced_analytics',
  'agenda_shifts',
  'copilot_read',
];

const EMPRESA_FEATURES: ReadonlyArray<FeatureKey> = [
  ...PRO_FEATURES,
  'multi_location',
  'consolidated_reports',
  'copilot_write',
  'api_access',
  'white_label',
  'custom_branding',
];

/** What each plan includes. Add-ons unlock extra keys on top of this. */
export const PLAN_FEATURES: Readonly<Record<PlanId, ReadonlyArray<FeatureKey>>> = {
  esencial: ESENCIAL_FEATURES,
  pro: PRO_FEATURES,
  empresa: EMPRESA_FEATURES,
};

/** Cheapest plan that includes a feature, for upgrade prompts. */
export function minPlanFor(key: FeatureKey): PlanId | null {
  for (const plan of PLAN_IDS) {
    if (PLAN_FEATURES[plan].includes(key)) return plan;
  }
  return null;
}

export function planIncludes(plan: PlanId, key: FeatureKey): boolean {
  return PLAN_FEATURES[plan].includes(key);
}

/** Professionals allowed per plan. null = unlimited. */
export const PLAN_MAX_PROFESSIONALS: Readonly<Record<PlanId, number | null>> = {
  esencial: 4,
  pro: 10,
  empresa: null,
};

/**
 * AI receptionist messages per month (Empresa: per location). Every plan
 * has a cap: a message costs about half a cent to two cents of model time,
 * and an unlimited plan let one busy or abused salon cost more than it pays.
 * Sized so AI stays around a fifth of the plan's price at a cent a message.
 */
export const PLAN_AI_CONVERSATIONS: Readonly<Record<PlanId, number>> = {
  esencial: 500,
  pro: 2000,
  empresa: 3000,
};

/** AI messages in the trial, whatever the trial unlocks otherwise. */
export const TRIAL_AI_MESSAGES = 500;

/**
 * Days of margin after the trial ends (`trialEnd`) before a salon that has
 * not chosen a plan goes read-only. During them the salon keeps working
 * exactly as in the trial (Pro, trial caps, writes, bookings on its page)
 * and stays `trialing`; only the panel and the emails say the trial is over.
 */
export const TRIAL_GRACE_DAYS = 3;

const TRIAL_DAY_MS = 24 * 60 * 60 * 1000;

function trialInstant(value: Date | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Until when a trialing salon keeps the trial's access: its trial end plus
 * the margin (TRIAL_GRACE_DAYS). Null without a valid trial end. Every
 * access decision (plan, caps, read-only) reads this, not `trialEnd`;
 * what is about the trial itself (its countdown, the T-3/T-1 emails)
 * keeps reading `trialEnd`.
 */
export function trialAccessUntil(trialEnd: Date | string | null | undefined): Date | null {
  const end = trialInstant(trialEnd);
  return end === null ? null : new Date(end + TRIAL_GRACE_DAYS * TRIAL_DAY_MS);
}

/** Whether a salon has the trial's access now: trialing, before trialEnd + margin. */
export function hasTrialAccess(
  status: string | null | undefined,
  trialEnd: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (status !== 'trialing') return false;
  const until = trialAccessUntil(trialEnd);
  return until !== null && until.getTime() > now.getTime();
}

/** Whether a salon is in the margin: trialing, its trial over, the margin not. */
export function inTrialGrace(
  status: string | null | undefined,
  trialEnd: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  const end = trialInstant(trialEnd);
  return end !== null && end <= now.getTime() && hasTrialAccess(status, trialEnd, now);
}

/** Messages each AI pack add-on adds to the month. */
export const AI_PACK_MESSAGES = 1000;

/**
 * Client messages in a typical receptionist conversation, for saying a cap
 * in conversations ("500 mensajes, unas 70 conversaciones"). A full booking
 * took 4 in a production trial; real chats run longer, so 7 errs on the
 * side of not promising too much. kiraroom.com uses the same figures.
 */
export const MESSAGES_PER_CONVERSATION = 7;

/** Approximate conversations in a number of AI messages, rounded down to tens. */
export function aiConversationsApprox(messages: number): number {
  return Math.floor(messages / MESSAGES_PER_CONVERSATION / 10) * 10;
}

/** A count in Spanish style for plan texts: 2000 -> "2.000" (es-ES leaves 4 digits ungrouped). */
export function formatCountEs(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Add-on keys that add AI messages (ai_expansion: the retired unlimited one). */
export const AI_PACK_ADDON_KEYS: ReadonlySet<string> = new Set(['ai_messages_1000', 'ai_expansion']);

/**
 * The month's AI message cap for a salon: the trial's, or its plan's (per
 * location on Empresa) plus its packs.
 */
export function aiMessageCap(opts: { plan: PlanId; inTrial: boolean; locations?: number | null; packs?: number }): number {
  if (opts.inTrial) return TRIAL_AI_MESSAGES + (opts.packs ?? 0) * AI_PACK_MESSAGES;
  const perLocation = opts.plan === 'empresa' ? Math.max(1, opts.locations ?? 1) : 1;
  return PLAN_AI_CONVERSATIONS[opts.plan] * perLocation + (opts.packs ?? 0) * AI_PACK_MESSAGES;
}

/**
 * A day's share of the month's cap, so an attack or a runaway loop is
 * stopped the same day instead of draining the month.
 */
export function aiDailyCap(monthlyCap: number): number {
  return Math.max(50, Math.ceil(monthlyCap / 10));
}

/** Minimum billable locations. Empresa bills per location from 1 upwards. */
export const PLAN_MIN_LOCATIONS: Readonly<Record<PlanId, number>> = {
  esencial: 1,
  pro: 1,
  empresa: 1,
};
