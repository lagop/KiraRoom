import { estimateCostUsd } from "../virtual-receptionist/providers/anthropic-models";

/**
 * The month's AI spend against the limit set in Anthropic's console, from
 * the tokens KiraRoom records for every model call (tenant_llm_usage): the
 * receptionist, the Copilot and the support assistant in Ayuda.
 *
 * An estimate at list prices: Anthropic's invoice is what counts, and other
 * use of the same workspace (the console's playground) is not in it.
 */

/** What KiraRoom assumes until the limit is typed in its console. */
export const AI_SPEND_DEFAULT_LIMIT_USD = 50;

/** Percentages of the limit that send an email, once each per month. */
export const AI_SPEND_ALERT_PERCENTS = [50, 80, 100] as const;

export interface AiSpendRow {
  tenantId: string;
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
}

export interface AiSpendTotals {
  spentUsd: number;
  calls: number;
  byModel: Array<{ model: string; calls: number; usd: number | null }>;
  byTenant: Array<{ tenantId: string; usd: number }>;
  /** Models without a price in anthropic-models.ts: their calls are not in spentUsd. */
  unpricedModels: string[];
}

export function rowCostUsd(row: AiSpendRow): number | null {
  return estimateCostUsd(row.model, {
    promptTokens: row.inputTokens,
    completionTokens: row.outputTokens,
    cachedInputTokens: row.cachedInputTokens,
    cacheWriteTokens: row.cacheWriteTokens,
  });
}

export function aiSpendTotals(rows: AiSpendRow[]): AiSpendTotals {
  const byModel = new Map<string, { calls: number; usd: number | null }>();
  const byTenant = new Map<string, number>();
  const unpriced = new Set<string>();
  let spentUsd = 0;
  let calls = 0;
  for (const row of rows) {
    const usd = rowCostUsd(row);
    calls += row.calls;
    const m = byModel.get(row.model) ?? { calls: 0, usd: 0 };
    m.calls += row.calls;
    if (usd === null) {
      unpriced.add(row.model);
      m.usd = null;
    } else {
      spentUsd += usd;
      if (m.usd !== null) m.usd += usd;
      byTenant.set(row.tenantId, (byTenant.get(row.tenantId) ?? 0) + usd);
    }
    byModel.set(row.model, m);
  }
  return {
    spentUsd,
    calls,
    byModel: [...byModel].map(([model, v]) => ({ model, ...v })).sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0)),
    byTenant: [...byTenant].map(([tenantId, usd]) => ({ tenantId, usd })).sort((a, b) => b.usd - a.usd),
    unpricedModels: [...unpriced].sort(),
  };
}

/** The alert percentages the spend has reached, lowest first. */
export function reachedPercents(spentUsd: number, limitUsd: number): number[] {
  if (!(limitUsd > 0)) return [];
  return AI_SPEND_ALERT_PERCENTS.filter((p) => spentUsd >= (limitUsd * p) / 100);
}

/** 1.234567 -> "1,23" (two decimals, Spanish comma). */
export function formatUsd(n: number): string {
  return n.toFixed(2).replace(".", ",");
}

/**
 * Whether a provider error is Anthropic refusing the call because a spend
 * limit was reached: the organisation's or workspace's own limit (400,
 * "You have reached your specified ... API usage limits") or the tier's cap
 * (429, error_code enforced_spend_limit_reached). Retrying does not help:
 * access comes back on the 1st or when the limit is raised.
 */
export function isSpendLimitError(error: unknown): boolean {
  const e = error as { message?: unknown; error?: unknown; status?: unknown } | null | undefined;
  if (!e) return false;
  let body = "";
  try {
    body = typeof e.error === "string" ? e.error : JSON.stringify(e.error ?? "");
  } catch {
    body = "";
  }
  const text = `${String(e.message ?? "")} ${body}`.toLowerCase();
  return (
    /reached your specified (workspace )?api usage limits/.test(text) || text.includes("enforced_spend_limit_reached")
  );
}
