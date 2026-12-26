import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  VOICE_ADDON_KEY,
  VOICE_ORDERS_PER_MONTH,
  VOICE_PACK_ORDERS,
  VOICE_PACK_PRICE_CENTS,
  VOICE_WARN_SHARE,
  type VoiceSource,
} from "@kira/shared";
import { PrismaService } from "../common/prisma/prisma.service";
import { FeatureFlagService } from "../common/feature-flags/feature-flag.service";
import { safeTimeZone } from "../gift-cards/gift-card-expiry";
import { nextMonthStart, salonMonth } from "../email-campaigns/email-quota.service";
import { TranscriptionService } from "./transcription.service";

/** Why a salon has no voice: the server is off, its plan has no Copilot, or it has not the add-on. */
export type VoiceAccess = "ready" | "off" | "not_in_plan" | "no_addon";

export interface VoiceUsage {
  /** The add-on's orders this month, and how many are used. */
  monthly: number;
  used: number;
  /** Orders left from the bonos; they do not expire. */
  packRemaining: number;
  remaining: number;
  /** 80 % of the month's orders gone. */
  warn: boolean;
  /** "YYYY-MM-DD": when the month's orders start again. */
  resetsOn: string;
  /** The bono, or null while it is not on sale. */
  pack: { orders: number; priceCents: number } | null;
}

export type VoiceReservation = { tenantId: string; month: string; paidBy: "plan" | "pack" };

/** An order becomes a question to the Copilot within this, or not at all. */
export const VOICE_ORDER_TTL_MS = 10 * 60_000;

/**
 * What a voice order may cost the platform in AI (transcription and the
 * Copilot's answer), in US dollars. Measured cost is about 0,002; the
 * salon's monthly AI budget grows by this for each order it has paid for,
 * so voice never eats the budget of what is typed.
 */
export const VOICE_ORDER_AI_BUDGET_USD = 0.003;

/**
 * Who has «Copiloto por voz» and how many orders are left. Apart from the
 * rest of voice so the Copilot can use it without a circular import.
 */
@Injectable()
export class VoiceUsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagService,
    private readonly config: ConfigService,
    private readonly transcription: TranscriptionService,
  ) {}

  /**
   * Four things at once: the server's switch, a provider set up, a plan with
   * the Copilot and the salon's add-on. One granted from the console with an
   * end stops on that day.
   */
  async access(tenantId: string, now: Date = new Date()): Promise<VoiceAccess> {
    if (!this.on("VOICE_ENABLED") || !this.transcription.provider()) return "off";
    const copilot = await this.flags.evaluate(tenantId, "copilot_read");
    if (!copilot.unlocked) return "not_in_plan";
    const row = await this.prisma.tenantAddOn.findFirst({
      where: { tenantId, status: "active", addOn: { key: VOICE_ADDON_KEY } },
      select: { stripeSubscriptionItemId: true, currentPeriodEnd: true },
    });
    if (!row) return "no_addon";
    const ended = !row.stripeSubscriptionItemId && row.currentPeriodEnd && row.currentPeriodEnd.getTime() <= now.getTime();
    return ended ? "no_addon" : "ready";
  }

  packOnSale(): boolean {
    return this.on("VOICE_PACK_ON_SALE");
  }

  async usage(tenantId: string, now: Date = new Date()): Promise<VoiceUsage> {
    const zone = await this.zone(tenantId);
    const month = salonMonth(zone, now);
    const [row, wallet] = await Promise.all([
      this.prisma.voiceUsageMonth.findUnique({ where: { tenantId_month: { tenantId, month } } }),
      this.prisma.voiceCreditWallet.findUnique({ where: { tenantId } }),
    ]);
    const used = row?.planUsed ?? 0;
    const packRemaining = Math.max(0, wallet?.creditsRemaining ?? 0);
    return {
      monthly: VOICE_ORDERS_PER_MONTH,
      used,
      packRemaining,
      remaining: Math.max(0, VOICE_ORDERS_PER_MONTH - used) + packRemaining,
      warn: used >= VOICE_ORDERS_PER_MONTH * VOICE_WARN_SHARE,
      resetsOn: nextMonthStart(zone, now),
      pack: this.packOnSale() ? { orders: VOICE_PACK_ORDERS, priceCents: VOICE_PACK_PRICE_CENTS } : null,
    };
  }

  /**
   * Takes one order of the month, or else one of the bono. The conditional
   * update is the lock: two people speaking at once cannot both take the
   * last one.
   */
  async reserve(tenantId: string, now: Date = new Date()): Promise<VoiceReservation | null> {
    const month = salonMonth(await this.zone(tenantId), now);
    await this.prisma.voiceUsageMonth.createMany({ data: [{ tenantId, month }], skipDuplicates: true });
    const plan = await this.prisma.voiceUsageMonth.updateMany({
      where: { tenantId, month, planUsed: { lt: VOICE_ORDERS_PER_MONTH } },
      data: { planUsed: { increment: 1 } },
    });
    if (plan.count > 0) return { tenantId, month, paidBy: "plan" };
    const pack = await this.prisma.voiceCreditWallet.updateMany({
      where: { tenantId, creditsRemaining: { gt: 0 } },
      data: { creditsRemaining: { decrement: 1 }, creditsUsedTotal: { increment: 1 } },
    });
    if (pack.count === 0) return null;
    await this.prisma.voiceUsageMonth.updateMany({ where: { tenantId, month }, data: { packUsed: { increment: 1 } } });
    return { tenantId, month, paidBy: "pack" };
  }

  /** Gives it back: nothing was heard, it was not for Kira, or the service failed. */
  async release({ tenantId, month, paidBy }: VoiceReservation): Promise<void> {
    if (paidBy === "plan") {
      await this.prisma.voiceUsageMonth.updateMany({
        where: { tenantId, month, planUsed: { gt: 0 } },
        data: { planUsed: { decrement: 1 } },
      });
      return;
    }
    await this.prisma.voiceCreditWallet.updateMany({
      where: { tenantId },
      data: { creditsRemaining: { increment: 1 }, creditsUsedTotal: { decrement: 1 } },
    });
    await this.prisma.voiceUsageMonth.updateMany({
      where: { tenantId, month, packUsed: { gt: 0 } },
      data: { packUsed: { decrement: 1 } },
    });
  }

  async recordOrder(
    reservation: VoiceReservation,
    order: { userId: string; source: VoiceSource; provider?: string; audioMs?: number; costMicroUsd?: number },
  ): Promise<string> {
    const row = await this.prisma.voiceOrder.create({
      data: { tenantId: reservation.tenantId, paidBy: reservation.paidBy, ...order },
      select: { id: true },
    });
    return row.id;
  }

  /** Marks the order as the question being asked now: the person's own, recent and once only. */
  async useOrder(id: string, user: { id: string; tenantId: string }, now: Date = new Date()): Promise<boolean> {
    const used = await this.prisma.voiceOrder.updateMany({
      where: {
        id,
        userId: user.id,
        tenantId: user.tenantId,
        usedAt: null,
        createdAt: { gt: new Date(now.getTime() - VOICE_ORDER_TTL_MS) },
      },
      data: { usedAt: now },
    });
    return used.count === 1;
  }

  /** The Copilot could not answer it: the order goes back, once. */
  async refundOrder(id: string, tenantId: string): Promise<void> {
    const order = await this.prisma.voiceOrder.findFirst({ where: { id, tenantId } });
    if (!order) return;
    const gone = await this.prisma.voiceOrder.deleteMany({ where: { id, tenantId } });
    if (gone.count !== 1) return;
    const month = salonMonth(await this.zone(tenantId), order.createdAt);
    await this.release({ tenantId, month, paidBy: order.paidBy === "pack" ? "pack" : "plan" });
  }

  /** What voice adds to the salon's monthly AI budget, in US dollars; nothing without the add-on. */
  async extraAiBudgetUsd(tenantId: string, now: Date = new Date()): Promise<number> {
    if ((await this.access(tenantId, now)) !== "ready") return 0;
    const month = salonMonth(await this.zone(tenantId), now);
    const [row, wallet] = await Promise.all([
      this.prisma.voiceUsageMonth.findUnique({ where: { tenantId_month: { tenantId, month } } }),
      this.prisma.voiceCreditWallet.findUnique({ where: { tenantId } }),
    ]);
    const orders = VOICE_ORDERS_PER_MONTH + (row?.packUsed ?? 0) + Math.max(0, wallet?.creditsRemaining ?? 0);
    return orders * VOICE_ORDER_AI_BUDGET_USD;
  }

  private async zone(tenantId: string): Promise<string> {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { timezone: true } });
    return safeTimeZone(tenant?.timezone);
  }

  private on(name: string): boolean {
    return String(this.config.get<string>(name) ?? "").trim().toLowerCase() === "true";
  }
}
