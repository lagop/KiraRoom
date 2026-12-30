/**
 * "Esta semana" in the platform console (audit 8 D12): the shape of
 * GET /saas/weekly (backend saas/weekly/weekly-digest.service.ts) and the
 * counts the home block shows.
 */
export interface WeeklyDigest {
  generatedAt: string;
  week: string;
  /** How many there are in all: the lists stop at 20. Absent from an older server. */
  totals?: {
    pastDue: number;
    trialsEnding: number;
    deletionRequests: number;
    retention: number;
    aiSalons: number;
    onboardingStuck: number;
  };
  pastDue: { id: string; name: string; paymentFailedAt: string | null; gracePeriodEndsAt: string | null }[];
  trialsEnding: { id: string; name: string; trialEnd: string; hasSubscription: boolean }[];
  deletionRequests: { id: string; name: string; deletionRequestedAt: string }[];
  retention: {
    enabled: boolean;
    items: { id: string; name: string; kind: "warn" | "anonymize"; anonymizeOn: string; dueNow: boolean }[];
  };
  aiSpend: {
    period: string;
    totalUsd: number;
    unpricedModels: string[];
    salons: { id: string; name: string; calls: number; outputTokens: number; usd: number }[];
  };
  onboardingStuck: { id: string; name: string; createdAt: string; days: number }[];
  openBugReports: {
    count: number;
    latest: { id: string; subject: string; status: string; createdAt: string; tenantName: string | null }[];
  };
}

/** How many there are of each, not how many the lists carry. */
export function weeklyTotals(d: WeeklyDigest): NonNullable<WeeklyDigest["totals"]> {
  return (
    d.totals ?? {
      pastDue: d.pastDue.length,
      trialsEnding: d.trialsEnding.length,
      deletionRequests: d.deletionRequests.length,
      retention: d.retention.items.length,
      aiSalons: d.aiSpend.salons.length,
      onboardingStuck: d.onboardingStuck.length,
    }
  );
}

export type WeeklyTone = "red" | "amber" | "gray";

export interface WeeklyCount {
  /** i18n key under saas.weekly. */
  labelKey: string;
  value: string;
  /** Anchor of the section on /saas/weekly. */
  anchor: string;
  tone: WeeklyTone;
}

/** One tile per block. Red: money or data at stake now; amber: soon; gray: nothing. */
export function weeklyCounts(d: WeeklyDigest): WeeklyCount[] {
  const n = (count: number, tone: WeeklyTone): WeeklyTone => (count > 0 ? tone : "gray");
  const total = weeklyTotals(d);
  const retentionNow = d.retention.items.filter((r) => r.dueNow).length;
  return [
    { labelKey: "count_past_due", value: String(total.pastDue), anchor: "past-due", tone: n(total.pastDue, "red") },
    { labelKey: "count_trials", value: String(total.trialsEnding), anchor: "trials", tone: n(total.trialsEnding, "amber") },
    { labelKey: "count_deletions", value: String(total.deletionRequests), anchor: "deletions", tone: n(total.deletionRequests, "red") },
    {
      labelKey: "count_retention",
      value: String(total.retention),
      anchor: "retention",
      tone: n(total.retention, retentionNow > 0 && d.retention.enabled ? "red" : "amber"),
    },
    { labelKey: "count_ai", value: `${d.aiSpend.totalUsd.toFixed(2)} $`, anchor: "ai", tone: "gray" },
    { labelKey: "count_onboarding", value: String(total.onboardingStuck), anchor: "onboarding", tone: n(total.onboardingStuck, "amber") },
    { labelKey: "count_bugs", value: String(d.openBugReports.count), anchor: "bugs", tone: n(d.openBugReports.count, "amber") },
  ];
}

/** Nothing to act on (AI spend alone is not a to-do). */
export function weeklyAllClear(d: WeeklyDigest): boolean {
  return (
    d.pastDue.length === 0 &&
    d.trialsEnding.length === 0 &&
    d.deletionRequests.length === 0 &&
    d.retention.items.length === 0 &&
    d.onboardingStuck.length === 0 &&
    d.openBugReports.count === 0
  );
}

/** The console is read by the platform owner: one language, one clock. */
const CONSOLE_DAY: [string, Intl.DateTimeFormatOptions] = ["es-ES", { timeZone: "Europe/Madrid", day: "numeric", month: "short" }];

/** "9 nov" on the Madrid calendar; a dash when there is no date. */
export function weeklyDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(...CONSOLE_DAY);
}

/** The hour of the same moment, on the same clock. */
export function weeklyTime(iso: string): string {
  const [locale, { timeZone }] = CONSOLE_DAY;
  return new Date(iso).toLocaleTimeString(locale, { timeZone, hour: "2-digit", minute: "2-digit" });
}
