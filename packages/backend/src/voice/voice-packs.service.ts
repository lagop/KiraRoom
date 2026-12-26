import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@prisma/client";
import type Stripe from "stripe";
import { formatCountEs, VOICE_PACK_ORDERS, VOICE_PACK_PRICE_CENTS } from "@kira/shared";
import { PrismaService } from "../common/prisma/prisma.service";
import { openPackCheckout } from "../payments/pack-checkout";
import { PlatformStripeConfigService } from "../platform/platform-stripe-config.service";
import { clientText as t } from "../translations/client-texts";
import { VoiceUsageService } from "./voice-usage.service";

/** The Checkout metadata kind of a bono de voz, for the Stripe webhook. */
export const VOICE_PACK_KIND = "voice_pack";

export function isVoicePackSession(session: Pick<Stripe.Checkout.Session, "metadata"> | null | undefined): boolean {
  return session?.metadata?.kind === VOICE_PACK_KIND;
}

type PackDb = Pick<PrismaService, "$transaction" | "voicePackPurchase" | "voiceCreditWallet">;

/**
 * Credits a paid bono de voz, from the Checkout session Stripe completed:
 * the orders and the price are the session's. Once per session, so a
 * webhook delivered twice is a no-op.
 */
export async function creditVoicePackFromCheckout(
  db: PackDb,
  session: Pick<Stripe.Checkout.Session, "id" | "metadata" | "payment_status" | "client_reference_id">,
  now: Date = new Date(),
): Promise<"credited" | "duplicate" | "unpaid" | "invalid"> {
  if (session.payment_status !== "paid") return "unpaid";
  const tenantId = session.metadata?.tenantId || session.client_reference_id || null;
  const orders = Number(session.metadata?.orders);
  const priceCents = Number(session.metadata?.priceCents ?? 0);
  if (!tenantId || !Number.isInteger(orders) || orders <= 0) return "invalid";
  try {
    await db.$transaction([
      db.voicePackPurchase.create({
        data: {
          tenantId,
          orders,
          priceCents: Number.isInteger(priceCents) ? priceCents : 0,
          source: "stripe",
          stripeCheckoutSessionId: session.id,
        },
      }),
      db.voiceCreditWallet.upsert({
        where: { tenantId },
        create: { tenantId, creditsRemaining: orders, creditsPurchasedTotal: orders, lastTopupAt: now },
        update: { creditsRemaining: { increment: orders }, creditsPurchasedTotal: { increment: orders }, lastTopupAt: now },
      }),
    ]);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return "duplicate";
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") return "invalid";
    throw err;
  }
  return "credited";
}

/** «Comprar bono de voz»: one payment, as many times as the salon wants, only with the add-on active. */
@Injectable()
export class VoicePacksService {
  private readonly logger = new Logger(VoicePacksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: VoiceUsageService,
    private readonly platformStripe: PlatformStripeConfigService,
    private readonly config: ConfigService,
  ) {}

  async createCheckout(tenantId: string): Promise<{ url: string }> {
    if (!this.usage.packOnSale() || (await this.usage.access(tenantId)) !== "ready") {
      throw new BadRequestException(t("voice.error.packNotOnSale"));
    }
    const session = await openPackCheckout(
      { prisma: this.prisma, platformStripe: this.platformStripe, config: this.config },
      {
        tenantId,
        name: `Bono de ${formatCountEs(VOICE_PACK_ORDERS)} órdenes de voz`,
        priceCents: VOICE_PACK_PRICE_CENTS,
        metadata: {
          kind: VOICE_PACK_KIND,
          tenantId,
          orders: String(VOICE_PACK_ORDERS),
          priceCents: String(VOICE_PACK_PRICE_CENTS),
        },
        successPath: "/dashboard/settings/copiloto-voz?bono=ok",
        cancelPath: "/dashboard/settings/copiloto-voz?bono=cancelado",
      },
    );
    this.logger.log(`Tenant ${tenantId}: bono de voz checkout ${session.id}`);
    return { url: session.url };
  }
}
