import { aiSpendTotals, isSpendLimitError, reachedPercents, AI_SPEND_DEFAULT_LIMIT_USD, type AiSpendRow } from "./ai-spend";
import { AiSpendService, alertDetail, alertKey } from "./ai-spend.service";

/**
 * The AI spend watch: the month's cost from the recorded tokens, emails at
 * 50 / 80 / 100 % of the limit set in Anthropic (once each), and spotting
 * Anthropic's "spend limit reached" refusals.
 */

const NOW = new Date("2026-12-15T10:00:00Z");

function row(over: Partial<AiSpendRow>): AiSpendRow {
  return {
    tenantId: "t1",
    model: "claude-haiku-5-5",
    calls: 1,
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    ...over,
  };
}

describe("aiSpendTotals", () => {
  it("prices every counter, per model and per salon, and leaves out models with no price", () => {
    // Haiku 5.5: 0,10 $ in, 0,50 $ out, cache read 0,01 $, cache write 0,125 $ per M tokens,
    // and 10 % more on all of them for US-only inference.
    const t = aiSpendTotals([
      row({ tenantId: "t1", calls: 3, inputTokens: 1_000_000, outputTokens: 1_000_000 }), // 0,66 $
      row({ tenantId: "t2", calls: 2, cachedInputTokens: 10_000_000, cacheWriteTokens: 8_000_000 }), // 0,11 + 1,10 $
      row({ tenantId: "t2", model: "some-gateway-model", calls: 5, inputTokens: 999 }),
    ]);
    expect(t.spentUsd).toBeCloseTo(1.87);
    expect(t.calls).toBe(10);
    expect(t.byTenant).toEqual([
      { tenantId: "t2", usd: expect.closeTo(1.21) },
      { tenantId: "t1", usd: expect.closeTo(0.66) },
    ]);
    expect(t.unpricedModels).toEqual(["some-gateway-model"]);
    expect(t.byModel.find((m) => m.model === "some-gateway-model")?.usd).toBeNull();
  });
});

describe("reachedPercents", () => {
  it("lists the alert percentages reached", () => {
    expect(reachedPercents(24.99, 50)).toEqual([]);
    expect(reachedPercents(25, 50)).toEqual([50]);
    expect(reachedPercents(42, 50)).toEqual([50, 80]);
    expect(reachedPercents(50, 50)).toEqual([50, 80, 100]);
    expect(reachedPercents(10, 0)).toEqual([]);
  });
});

describe("isSpendLimitError", () => {
  it("spots the workspace or organisation limit (400) and the tier cap (429)", () => {
    expect(
      isSpendLimitError({
        status: 400,
        message: "400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.\"}}",
      }),
    ).toBe(true);
    expect(
      isSpendLimitError({
        status: 400,
        message: "Bad request",
        error: { type: "error", error: { type: "invalid_request_error", message: "You have reached your specified API usage limits." } },
      }),
    ).toBe(true);
    expect(
      isSpendLimitError({
        status: 429,
        error: { type: "error", error: { type: "rate_limit_error", details: { error_code: "enforced_spend_limit_reached" } } },
      }),
    ).toBe(true);
  });

  it("leaves other errors alone (an ordinary rate limit, a network failure)", () => {
    expect(isSpendLimitError({ status: 429, message: "rate_limit_error: Number of request tokens has exceeded your per-minute rate limit" })).toBe(false);
    expect(isSpendLimitError(new Error("ECONNRESET"))).toBe(false);
    expect(isSpendLimitError(null)).toBe(false);
  });
});

function make(opts: { rows?: AiSpendRow[]; limit?: number | null; sendOk?: boolean } = {}) {
  const store = new Map<string, string>();
  const redis = {
    setIfAbsent: jest.fn(async (k: string, v: string) => {
      if (store.has(k)) return false;
      store.set(k, v);
      return true;
    }),
    del: jest.fn(async (k: string) => {
      store.delete(k);
    }),
  };
  let limit = opts.limit === undefined ? null : opts.limit;
  const prisma = {
    platformAiSpendConfig: {
      findUnique: jest.fn(async () => (limit === null ? null : { monthlyLimitUsd: limit, updatedAt: NOW, updatedBy: "a@b.c" })),
      upsert: jest.fn(async ({ create }: any) => {
        limit = create.monthlyLimitUsd;
      }),
    },
    tenantLlmUsage: {
      findMany: jest.fn(async () =>
        (opts.rows ?? []).map((r) => ({
          ...r,
          inputTokens: BigInt(r.inputTokens),
          outputTokens: BigInt(r.outputTokens),
          cachedInputTokens: BigInt(r.cachedInputTokens),
          cacheWriteTokens: BigInt(r.cacheWriteTokens),
        })),
      ),
    },
    tenant: { findMany: jest.fn(async () => [{ id: "t1", name: "Salón Aurora" }]) },
    user: { findUnique: jest.fn(async () => ({ email: "owner@kiraroom.test" })) },
  };
  const alerts = { notify: jest.fn(async () => opts.sendOk ?? true) };
  const auditLog = { record: jest.fn(async () => ({ id: "a1" })) };
  const service = new AiSpendService(prisma as any, redis as any, alerts as any, auditLog as any);
  return { service, prisma, redis, alerts, auditLog, store };
}

/** Output tokens on Haiku 5.5 that cost `usd` dollars (0,55 $ per M, US-only inference included). */
const spend = (usd: number) => row({ outputTokens: Math.round((usd * 1_000_000) / 0.55) });

describe("AiSpendService", () => {
  it("uses 50 $ until the limit is typed in the console, and reads this month only", async () => {
    const { service, prisma } = make({ rows: [spend(5)] });
    const s = await service.summary(NOW);
    expect(s.limitUsd).toBe(AI_SPEND_DEFAULT_LIMIT_USD);
    expect(s.limitSet).toBe(false);
    expect(s.spentUsd).toBeCloseTo(5);
    expect(s.percent).toBeCloseTo(10);
    expect(s.topSalons).toEqual([{ tenantId: "t1", name: "Salón Aurora", usd: expect.closeTo(5) }]);
    expect(prisma.tenantLlmUsage.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { period: "2026-12" } }));
  });

  it("below 50 %: no email", async () => {
    const { service, alerts } = make({ rows: [spend(24)], limit: 50 });
    expect(await service.checkAndAlert(NOW)).toBeNull();
    expect(alerts.notify).not.toHaveBeenCalled();
  });

  it("emails once at 50 %, and not again the next hour", async () => {
    const { service, alerts } = make({ rows: [spend(26)], limit: 50 });
    expect(await service.checkAndAlert(NOW)).toBe(50);
    expect(await service.checkAndAlert(NOW)).toBeNull();
    expect(alerts.notify).toHaveBeenCalledTimes(1);
    expect(alerts.notify).toHaveBeenCalledWith("ai_spend", expect.stringContaining("26,00 $ de 50 $"), expect.any(String), "2026-12:50");
  });

  it("a jump past several percentages sends only the highest, and marks the lower ones", async () => {
    const { service, alerts, store } = make({ rows: [spend(43)], limit: 50 });
    expect(await service.checkAndAlert(NOW)).toBe(80);
    expect(alerts.notify).toHaveBeenCalledTimes(1);
    expect(store.has(alertKey("2026-12", 50))).toBe(true);
  });

  it("an email that could not be sent is tried again the next hour", async () => {
    const { service, store } = make({ rows: [spend(26)], limit: 50, sendOk: false });
    expect(await service.checkAndAlert(NOW)).toBeNull();
    expect(store.has(alertKey("2026-12", 50))).toBe(false);
  });

  it("a new limit is saved, audited, and starts the month's warnings again", async () => {
    const { service, auditLog, store } = make({ rows: [spend(26)], limit: 50 });
    await service.checkAndAlert(NOW);
    const s = await service.setLimit(150, { id: "u1", role: "saas_owner" }, NOW);
    expect(s.limitUsd).toBe(150);
    expect(auditLog.record).toHaveBeenCalledWith(
      "platform.ai_spend_limit.updated",
      expect.objectContaining({ metadata: { monthlyLimitUsd: 150, previous: 50 } }),
    );
    expect(store.size).toBe(0);
  });

  it("the email says what stops, how to raise the limit and who spends most", async () => {
    const { service } = make({ rows: [spend(41)], limit: 50 });
    const text = alertDetail(await service.summary(NOW), 80);
    expect(text).toContain("recepcionista, copiloto y asistente de Ayuda");
    expect(text).toContain("Spend limits > Workspace limits");
    expect(text).toContain("Salón Aurora: 41,00 $");
  });
});
