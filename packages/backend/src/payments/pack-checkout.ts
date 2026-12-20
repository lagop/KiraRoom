import { ConflictException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import type Stripe from "stripe";
import type { PrismaService } from "../common/prisma/prisma.service";
import type { PlatformStripeConfigService } from "../platform/platform-stripe-config.service";
import {
  keyMode,
  livemodeOf,
  sameStripeMode,
  TEST_MODE_PAYMENTS_REFUSED,
  testModeRefusesPayment,
} from "../platform/stripe-settings";
import { clientText as t } from "../translations/client-texts";
import { PLATFORM_BILLING_CURRENCY } from "./charge-currency";

export interface PackCheckout {
  tenantId: string;
  /** What Stripe's page and receipt call it. */
  name: string;
  priceCents: number;
  /** Read back by the webhook that credits it. */
  metadata: Record<string, string>;
  successPath: string;
  cancelPath: string;
}

/**
 * A bono bought by a salon (marketing emails, voice orders): a one-off
 * Stripe Checkout payment on KiraRoom's own account. Nothing is credited
 * here; the Stripe webhook does it once the payment is confirmed.
 */
export async function openPackCheckout(
  deps: { prisma: PrismaService; platformStripe: PlatformStripeConfigService; config: ConfigService },
  pack: PackCheckout,
): Promise<{ id: string; url: string }> {
  const stripe = deps.platformStripe.client();
  if (!stripe) {
    throw new ServiceUnavailableException(t("emailcampaign.error.paymentsNotConfigured"));
  }
  const tenant = await deps.prisma.tenant.findUnique({
    where: { id: pack.tenantId },
    select: { id: true, email: true, stripeCustomerId: true, stripeCustomerLivemode: true, isInternal: true },
  });
  if (!tenant) throw new NotFoundException(t("emailcampaign.error.salonNotFound"));
  const livemode = livemodeOf(keyMode(deps.platformStripe.current().secretKey));
  // Nothing is charged with test keys: a real salon cannot buy (D8).
  if (testModeRefusesPayment(livemode, tenant)) {
    throw new ConflictException(TEST_MODE_PAYMENTS_REFUSED);
  }
  // A customer created with the other Stripe mode's keys does not exist
  // for these (P2): Checkout creates a new one instead.
  const customerId = sameStripeMode(tenant.stripeCustomerLivemode, livemode) ? tenant.stripeCustomerId : null;

  const base = String(deps.config.get("FRONTEND_URL") || "http://localhost:3000").replace(/\/+$/, "");
  // The same VAT handling as the plan checkout (Stripe Tax, behind the
  // platform's switch).
  const tax = deps.platformStripe.current().taxEnabled
    ? {
        automatic_tax: { enabled: true },
        tax_id_collection: { enabled: true },
        ...(customerId ? { customer_update: { name: "auto", address: "auto" } } : {}),
      }
    : {};
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    ...(customerId
      ? { customer: customerId }
      : { customer_creation: "always", ...(tenant.email ? { customer_email: tenant.email } : {}) }),
    payment_method_types: ["card"],
    line_items: [
      {
        price_data: {
          currency: PLATFORM_BILLING_CURRENCY,
          product_data: { name: pack.name },
          unit_amount: pack.priceCents,
        },
        quantity: 1,
      },
    ],
    client_reference_id: pack.tenantId,
    metadata: pack.metadata,
    payment_intent_data: { metadata: pack.metadata },
    success_url: `${base}${pack.successPath}`,
    cancel_url: `${base}${pack.cancelPath}`,
    ...(tax as Record<string, unknown>),
  } as Stripe.Checkout.SessionCreateParams);
  if (!session.url) throw new ServiceUnavailableException(t("emailcampaign.error.noPaymentPage"));
  return { id: session.id, url: session.url };
}
