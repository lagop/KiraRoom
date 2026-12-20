import { VOICE_ORDERS_PER_MONTH, VOICE_PACK_ORDERS } from "@kira/shared";
import { Prisma } from "@prisma/client";
import { AssistantTierService, VOICE_WRITE_TOOLS } from "../assistant/assistant-tier.service";
import { creditVoicePackFromCheckout, VoicePacksService } from "./voice-packs.service";
import { VoiceUsageService } from "./voice-usage.service";

const NOW = new Date("2026-12-20T10:00:00Z");

/** The voice tables in memory, for one salon. */
function setup(opts: { used?: number; pack?: number; addOn?: object | null; env?: Record<string, string>; provider?: string | null; copilot?: boolean } = {}) {
  const month = { tenantId: "t-1", month: "2026-12", planUsed: opts.used ?? 0, packUsed: 0 };
  const wallet = { creditsRemaining: opts.pack ?? 0, creditsUsedTotal: 0 };
  const orders = new Map<string, any>();
  const bump = (row: any, data: any) => {
    for (const [k, v] of Object.entries<any>(data)) row[k] += v.increment ?? -v.decrement;
  };
  const prisma: any = {
    tenant: { findUnique: jest.fn(async () => ({ timezone: "Europe/Madrid" })) },
    tenantAddOn: {
      findFirst: jest.fn(async () => (opts.addOn === undefined ? { stripeSubscriptionItemId: "si_1", currentPeriodEnd: null } : opts.addOn)),
    },
    voiceUsageMonth: {
      findUnique: jest.fn(async () => month),
      createMany: jest.fn(async () => ({ count: 0 })),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (where.planUsed?.lt !== undefined && !(month.planUsed < where.planUsed.lt)) return { count: 0 };
        if (where.planUsed?.gt !== undefined && !(month.planUsed > where.planUsed.gt)) return { count: 0 };
        if (where.packUsed?.gt !== undefined && !(month.packUsed > where.packUsed.gt)) return { count: 0 };
        bump(month, data);
        return { count: 1 };
      }),
    },
    voiceCreditWallet: {
      findUnique: jest.fn(async () => wallet),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (where.creditsRemaining?.gt !== undefined && !(wallet.creditsRemaining > where.creditsRemaining.gt)) return { count: 0 };
        bump(wallet, data);
        return { count: 1 };
      }),
    },
    voiceOrder: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `o-${orders.size + 1}`, usedAt: null, createdAt: NOW, ...data };
        orders.set(row.id, row);
        return row;
      }),
      findFirst: jest.fn(async ({ where }: any) => orders.get(where.id) ?? null),
      deleteMany: jest.fn(async ({ where }: any) => ({ count: orders.delete(where.id) ? 1 : 0 })),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const row = orders.get(where.id);
        const ok = row && !row.usedAt && row.userId === where.userId && row.tenantId === where.tenantId && row.createdAt > where.createdAt.gt;
        if (ok) Object.assign(row, data);
        return { count: ok ? 1 : 0 };
      }),
    },
  };
  const env: Record<string, string> = { VOICE_ENABLED: "true", ...opts.env };
  const config = { get: (k: string) => env[k] };
  const flags = { evaluate: jest.fn(async () => ({ unlocked: opts.copilot ?? true })) };
  const transcription = { provider: () => (opts.provider === undefined ? "deepgram" : opts.provider) };
  const usage = new VoiceUsageService(prisma, flags as any, config as any, transcription as any);
  return { usage, prisma, month, wallet, config };
}

describe("who has voice", () => {
  it("takes the switch, a provider, the plan and the add-on", async () => {
    expect(await setup().usage.access("t-1", NOW)).toBe("ready");
    expect(await setup({ env: { VOICE_ENABLED: "" } }).usage.access("t-1", NOW)).toBe("off");
    expect(await setup({ provider: null }).usage.access("t-1", NOW)).toBe("off");
    expect(await setup({ copilot: false }).usage.access("t-1", NOW)).toBe("not_in_plan");
    expect(await setup({ addOn: null }).usage.access("t-1", NOW)).toBe("no_addon");
  });

  it("one granted by hand ends on its day; one paid in Stripe is Stripe's to end", async () => {
    const past = new Date("2026-12-19T00:00:00Z");
    const granted = { stripeSubscriptionItemId: null, currentPeriodEnd: past };
    expect(await setup({ addOn: granted }).usage.access("t-1", NOW)).toBe("no_addon");
    expect(await setup({ addOn: { ...granted, stripeSubscriptionItemId: "si_1" } }).usage.access("t-1", NOW)).toBe("ready");
  });
});

describe("the month's orders", () => {
  it("spends the month first, then the bono, then nothing", async () => {
    const s = setup({ used: VOICE_ORDERS_PER_MONTH - 1, pack: 1 });
    expect((await s.usage.reserve("t-1", NOW))?.paidBy).toBe("plan");
    expect((await s.usage.reserve("t-1", NOW))?.paidBy).toBe("pack");
    expect(await s.usage.reserve("t-1", NOW)).toBeNull();
    expect(s.month).toMatchObject({ planUsed: VOICE_ORDERS_PER_MONTH, packUsed: 1 });
    expect(s.wallet).toEqual({ creditsRemaining: 0, creditsUsedTotal: 1 });
  });

  it("gives an order back to where it came from", async () => {
    const s = setup({ used: VOICE_ORDERS_PER_MONTH - 1, pack: 1 });
    const plan = await s.usage.reserve("t-1", NOW);
    const pack = await s.usage.reserve("t-1", NOW);
    await s.usage.release(plan!);
    await s.usage.release(pack!);
    expect(s.month).toMatchObject({ planUsed: VOICE_ORDERS_PER_MONTH - 1, packUsed: 0 });
    expect(s.wallet).toEqual({ creditsRemaining: 1, creditsUsedTotal: 0 });
  });

  it("tells what is left, warns at 80 % and offers the bono only while it is on sale", async () => {
    expect(await setup({ used: 1599 }).usage.usage("t-1", NOW)).toEqual({
      monthly: 2000, used: 1599, packRemaining: 0, remaining: 401, warn: false, resetsOn: "2027-01-01", pack: null,
    });
    const on = await setup({ used: 1600, pack: 30, env: { VOICE_PACK_ON_SALE: "true" } }).usage.usage("t-1", NOW);
    expect(on).toMatchObject({ warn: true, remaining: 430, pack: { orders: 1000, priceCents: 900 } });
  });

  it("an order is one question, the person's own and recent; it goes back once", async () => {
    const s = setup();
    const id = await s.usage.recordOrder((await s.usage.reserve("t-1", NOW))!, { userId: "u-1", source: "tap" });
    const me = { id: "u-1", tenantId: "t-1" };
    expect(await s.usage.useOrder(id, { ...me, id: "u-2" }, NOW)).toBe(false);
    expect(await s.usage.useOrder(id, { ...me, tenantId: "t-2" }, NOW)).toBe(false);
    expect(await s.usage.useOrder(id, me, new Date(NOW.getTime() + 11 * 60_000))).toBe(false);
    expect(await s.usage.useOrder(id, me, NOW)).toBe(true);
    expect(await s.usage.useOrder(id, me, NOW)).toBe(false);
    await s.usage.refundOrder(id, "t-1");
    await s.usage.refundOrder(id, "t-1");
    expect(s.month.planUsed).toBe(0);
  });
});

describe("what voice opens in the Copilot", () => {
  const tiers = (plan: string, voice: any, spentUsd = 0, write = false) =>
    new AssistantTierService(
      {
        copilotUsageDay: { aggregate: async () => ({ _sum: { costMicroUsd: BigInt(Math.round(spentUsd * 1e6)) } }) },
        tenant: { findUnique: async () => ({ subscriptionStatus: "active", trialEnd: null }) },
      } as any,
      { getContext: async () => ({ planFeatures: { pro: ["copilot_read"], premium: ["copilot_read", "copilot_write"] }[plan] ?? [] }), isEnabled: async () => write } as any,
      { get: () => undefined } as any,
      voice,
    );

  it("Pro writes by voice only, and only in the diary and the client's file", async () => {
    const pro = tiers("pro", setup().usage);
    expect(await pro.allowedWriteTools("t-1")).toEqual([]);
    expect(await pro.allowedWriteTools("t-1", { voice: true })).toEqual([...VOICE_WRITE_TOOLS]);
    expect(VOICE_WRITE_TOOLS).not.toContain("send_message");
    expect(await tiers("esencial", setup().usage).allowedWriteTools("t-1", { voice: true })).toEqual([]);
  });

  it("a Pro salon may approve only what it asked for by voice, while it has the add-on", async () => {
    expect(await tiers("pro", setup().usage).mayResolve("t-1", { viaVoice: true })).toBe(true);
    expect(await tiers("pro", setup().usage).mayResolve("t-1", { viaVoice: false })).toBe(false);
    expect(await tiers("pro", setup({ addOn: null }).usage).mayResolve("t-1", { viaVoice: true })).toBe(false);
    expect(await tiers("premium", undefined, 0, true).mayResolve("t-1", {})).toBe(true);
  });

  it("the AI budget grows by what the salon has paid for, and not without the add-on", async () => {
    const cap = tiers("pro", undefined).monthlyCostCapUsd();
    expect(await tiers("pro", setup().usage, cap + 1).isOverCostCap("t-1", NOW)).toBe(false);
    expect(await tiers("pro", setup().usage, cap + 6.01).isOverCostCap("t-1", NOW)).toBe(true);
    expect(await tiers("pro", setup({ addOn: null }).usage, cap + 1).isOverCostCap("t-1", NOW)).toBe(true);
  });
});

describe("the bono", () => {
  const session = (over: object = {}) =>
    ({ id: "cs_1", payment_status: "paid", client_reference_id: "t-1", metadata: { kind: "voice_pack", tenantId: "t-1", orders: "1000", priceCents: "900" }, ...over }) as any;
  const db = (fail?: string) => ({
    $transaction: jest.fn(async () => {
      if (fail) throw new Prisma.PrismaClientKnownRequestError("x", { code: fail, clientVersion: "x" });
    }),
    voicePackPurchase: { create: jest.fn() },
    voiceCreditWallet: { upsert: jest.fn() },
  });

  it("is credited once, when it is paid", async () => {
    const ok = db();
    expect(await creditVoicePackFromCheckout(ok as any, session(), NOW)).toBe("credited");
    expect(ok.voiceCreditWallet.upsert.mock.calls[0][0].update.creditsRemaining).toEqual({ increment: VOICE_PACK_ORDERS });
    expect(await creditVoicePackFromCheckout(db() as any, session({ payment_status: "unpaid" }), NOW)).toBe("unpaid");
    expect(await creditVoicePackFromCheckout(db() as any, session({ metadata: { orders: "-5" } }), NOW)).toBe("invalid");
    expect(await creditVoicePackFromCheckout(db("P2002") as any, session(), NOW)).toBe("duplicate");
    expect(await creditVoicePackFromCheckout(db("P2003") as any, session(), NOW)).toBe("invalid");
  });

  it("opens no payment while it is not on sale or without the add-on", async () => {
    for (const s of [setup(), setup({ addOn: null, env: { VOICE_PACK_ON_SALE: "true" } })]) {
      const stripe = { client: jest.fn() };
      await expect(new VoicePacksService(s.prisma, s.usage, stripe as any, s.config as any).createCheckout("t-1")).rejects.toThrow(
        "no está a la venta",
      );
      expect(stripe.client).not.toHaveBeenCalled();
    }
  });
});
