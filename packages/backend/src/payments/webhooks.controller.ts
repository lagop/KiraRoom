import { BadRequestException, Controller, Post, Body, Headers, RawBodyRequest, Req, HttpCode, HttpException, HttpStatus, Logger, Optional } from "@nestjs/common";
import { PLATFORM_BILLING_CURRENCY } from './charge-currency';
import { recordChargeRefund, recordSubscriptionInvoice } from './subscription-invoices';
import { Request } from 'express';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { PaymentsService } from './payments.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { EmailService } from '../notifications/services/email.service';
import { AddOnsService, addOnStatusFromStripe } from './services/addons.service';
import { MessageBundlesService } from '../message-bundles/message-bundles.service';
import { Public } from '../auth/decorators/public.decorator';
import { activationFromCheckout, activationFromSubscription, liveStatusFor, PlanActivation } from './plan-activation';
import { ReadOnlyNoticeService } from './read-only-notice.service';
import { PlatformStripeConfigService } from '../platform/platform-stripe-config.service';
import { creditEmailPackFromCheckout, isEmailPackSession } from '../email-campaigns/email-packs.service';
import { creditVoicePackFromCheckout, isVoicePackSession } from '../voice/voice-packs.service';
import { appBaseUrl } from '../common/app-base-url';
import { livemodeOf, webhookSecretsFor } from '../platform/stripe-settings';
import { PRODUCT_EVENTS, ProductEventsService } from '../common/telemetry/product-events.service';
import { ReferralRewardsService } from './services/referral-rewards.service';

/**
 * The event's `livemode` read from the payload before it is verified: only
 * to choose which webhook secret to try first. Null when it cannot be read.
 */
export function unverifiedLivemode(rawBody: string, body: unknown): boolean | null {
  try {
    const parsed = JSON.parse(rawBody);
    if (typeof parsed?.livemode === 'boolean') return parsed.livemode;
  } catch {
    // fall through to the parsed body
  }
  const fromBody = (body as { livemode?: unknown } | null)?.livemode;
  return typeof fromBody === 'boolean' ? fromBody : null;
}

@Controller('webhooks')
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);

  /** KiraRoom's Stripe account and webhook secret: the console's, else .env. */
  private get stripe(): Stripe | null {
    return this.platformStripe.client();
  }

  private get webhookSecret(): string {
    return this.platformStripe.current().webhookSecret ?? '';
  }

  constructor(
    private readonly configService: ConfigService,
    private readonly paymentsService: PaymentsService,
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly addonsService: AddOnsService,
    private readonly messageBundles: MessageBundlesService,
    private readonly readOnlyNotices: ReadOnlyNoticeService,
    private readonly platformStripe: PlatformStripeConfigService,
    // The activation funnel's last step (TelemetryModule is global).
    @Optional() private readonly events?: ProductEventsService,
    // "Recomienda un salón": the free month of both salons.
    @Optional() private readonly referrals?: ReferralRewardsService,
  ) {}

  // Public: Stripe never has a session. It required one, so every event got
  // a 401 and no payment ever activated an account. The signature checked
  // below is what authenticates the caller.
  @Post('stripe')
  @Public()
  @HttpCode(HttpStatus.OK)
  async handleStripeWebhook(
    @Headers('stripe-signature') signature: string,
    @Body() body: any,
    @Req() req: RawBodyRequest<Request>,
  ) {
    // SEC-3 (P2A-staff-copilot GA): refuse to process unsigned events in
    // production. The startup check in main.ts already refuses to boot
    // when STRIPE_SECRET_KEY is set but STRIPE_WEBHOOK_SECRET is missing
    // in production — this is the defense-in-depth backstop in case the
    // config drifts between deploys (e.g. someone manually edits .env).
    //
    // We return 503 (not 401) so Stripe keeps retrying — this is
    // operator action, not a client error.
    const allowUnverified = process.env.ALLOW_UNVERIFIED_STRIPE_WEBHOOK === '1';
    const isProd = process.env.NODE_ENV === 'production';

    if (!this.webhookSecret || !this.stripe) {
      if (isProd && !allowUnverified) {
        this.logger.error(
          'Stripe webhook called but no webhook secret is set (console or STRIPE_WEBHOOK_SECRET); refusing to process unsigned event in production.',
        );
        throw new HttpException(
          'Stripe webhook not configured',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      this.logger.warn(
        'Stripe webhook secret not configured; processing event unverified (dev/test only).',
      );
      return this.processStripeEvent(body);
    }

    // Production + missing signature header: same refusal. A missing
    // signature on a webhook that requires one is always operator error
    // or an attacker — never process it.
    if (!signature) {
      if (isProd && !allowUnverified) {
        this.logger.error(
          'Stripe webhook called with no stripe-signature header in production; refusing.',
        );
        throw new HttpException(
          'Missing stripe-signature header',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      this.logger.warn(
        'Stripe webhook called without stripe-signature header (dev/test only).',
      );
      return this.processStripeEvent(body);
    }

    // Verify webhook signature: with the secret of the event's mode first
    // (test and live events are signed with different secrets; the other
    // mode's is optional, see PlatformStripeConfigService).
    const rawBody = req.rawBody?.toString() || JSON.stringify(body);
    const secrets = webhookSecretsFor(this.platformStripe.current(), unverifiedLivemode(rawBody, body));

    let event: Stripe.Event | null = null;
    let lastError: Error | null = null;
    for (const secret of secrets) {
      try {
        event = this.stripe.webhooks.constructEvent(rawBody, signature, secret);
        break;
      } catch (err) {
        lastError = err as Error;
      }
    }
    if (!event) {
      // 400, not 200: a forged event is refused, and a real one signed with
      // another secret shows up as failing in the Stripe dashboard, which
      // retries it, instead of being acknowledged and lost.
      this.logger.warn(`Stripe webhook signature verification failed: ${lastError?.message ?? 'no webhook secret'}`);
      throw new BadRequestException('Invalid Stripe signature');
    }

    // Process the event
    return this.processStripeEvent(event);
  }

  /**
   * An event of the other mode than the secret key in force (test events
   * while charging for real, or the other way round) is acknowledged and not
   * applied: a test payment must never activate a plan while live keys are
   * in force, and a live one is not KiraRoom's while it runs on test keys.
   * 200, so Stripe stops retrying it. Null when the event is to be applied.
   */
  private otherModeEvent(event: Stripe.Event): { received: true; ignored: 'other_mode' } | null {
    const mode = this.platformStripe?.mode?.() ?? 'none';
    if (mode === 'none' || typeof event?.livemode !== 'boolean') return null;
    if (event.livemode === (mode === 'live')) return null;
    this.logger.warn(
      `Ignoring Stripe event ${event.id} (${event.type}): it is ${event.livemode ? 'live' : 'test'} mode and the platform's keys are ${mode} mode`,
    );
    return { received: true, ignored: 'other_mode' };
  }

  private async processStripeEvent(event: Stripe.Event) {
    console.log(`[WebhooksController] Processing Stripe event: ${event.type}`);
    const ignored = this.otherModeEvent(event);
    if (ignored) return ignored;

    // Stripe delivers each event at least once and retries it for days, so
    // the same event can arrive again long after it was applied (an old
    // "subscription active" replayed after the salon cancelled reactivated
    // it). Each event id is handled once; if handling fails, the claim is
    // released so Stripe's retry gets another go.
    const claimed = await this.claimEvent(event);
    if (claimed === 'duplicate') {
      this.logger.log(`Stripe event ${event.id} (${event.type}) already handled; skipping`);
      return { received: true, duplicate: true };
    }
    try {
      await this.routeStripeEvent(event);
    } catch (err) {
      if (claimed === 'claimed') await this.releaseEvent(event.id);
      throw err;
    }
    return { received: true };
  }

  /**
   * Records the event id before handling it. 'unclaimed' when the event has
   * no id (the unsigned dev/test path).
   */
  private async claimEvent(event: Stripe.Event): Promise<'claimed' | 'duplicate' | 'unclaimed'> {
    if (!event?.id) return 'unclaimed';
    try {
      await this.prisma.stripeWebhookEvent.create({
        data: { id: event.id, type: String(event.type ?? '') },
      });
      return 'claimed';
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') return 'duplicate';
      throw err;
    }
  }

  private async releaseEvent(id: string) {
    try {
      await this.prisma.stripeWebhookEvent.delete({ where: { id } });
    } catch (err) {
      this.logger.error(`Could not release Stripe event ${id} for a retry: ${(err as Error).message}`);
    }
  }

  private async routeStripeEvent(event: Stripe.Event) {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        // A bono de emails (one-off payment): its emails go to the salon's
        // wallet, once per session; paused campaigns go on by themselves.
        if (isEmailPackSession(session)) {
          const result = await creditEmailPackFromCheckout(this.prisma, session);
          this.logger.log(`Bono de emails checkout ${session.id}: ${result}`);
          break;
        }
        // The same for a bono de voz.
        if (isVoicePackSession(session)) {
          const result = await creditVoicePackFromCheckout(this.prisma, session);
          this.logger.log(`Bono de voz checkout ${session.id}: ${result}`);
          break;
        }
        // Once per purchase: the checkout's own event. subscription.created and
        // every later update come through activatePlan too.
        const activation = activationFromCheckout(session);
        if (activation && (await this.activatePlan(activation))) {
          await this.readOnlyNotices.notifyPlan(activation.tenantId, 'contracted');
        }
        break;
      }
      // payment_intent.succeeded / payment_failed and charge.refunded used to
      // mark a salon payment paid or failed by its Stripe id (charge.refunded
      // is handled again below, but only for the console's invoice copies). These are
      // KiraRoom's own account's events (plan billing), never a salon's
      // client payments, and no salon payment has a PaymentIntent: they are
      // left unhandled (default) until online client payments exist.
      case 'customer.subscription.created':
        await this.handleSubscriptionLifecycle(
          event.data.object as Stripe.Subscription,
          'created',
        );
        break;

      case 'customer.subscription.updated':
        await this.handleSubscriptionLifecycle(
          event.data.object as Stripe.Subscription,
          'updated',
        );
        break;

      case 'customer.subscription.deleted':
        await this.handleSubscriptionLifecycle(
          event.data.object as Stripe.Subscription,
          'deleted',
        );
        break;

      case 'invoice.paid':
        await this.handleInvoicePaid(event.data.object as Stripe.Invoice);
        break;

      case 'invoice.payment_failed':
        await this.handleInvoicePaymentFailed(event.data.object as Stripe.Invoice);
        break;

      // Only to note a refund on the console's copy of the invoice it paid.
      case 'charge.refunded':
        await this.handleChargeRefunded(event.data.object as Stripe.Charge);
        break;

      default:
        console.log(`[WebhooksController] Unhandled event type: ${event.type}`);
    }
  }

  /**
   * Router for `customer.subscription.{created,updated,deleted}`. The
   * `metadata.kind` field on each subscription decides the destination:
   *
   *   - `metadata.kind === 'addon'`      -> P2A-receptionist-v2: provision
   *                                       or cancel the tenant_add_on row.
   *                                       (Add-ons bought before they
   *                                       became items of the plan
   *                                       subscription.)
   *   - anything else (incl. undefined)  -> plan subscription status
   *                                       reconciliation, then its add-on
   *                                       items: one added activates that
   *                                       add-on, one removed (or the
   *                                       subscription ending) deactivates
   *                                       it.
   */
  private async handleSubscriptionLifecycle(
    subscription: Stripe.Subscription,
    event: 'created' | 'updated' | 'deleted',
  ) {
    const kind = subscription.metadata?.kind;
    if (kind === 'addon') {
      await this.handleAddonSubscription(subscription, event);
      return;
    }
    await this.handlePlanSubscription(subscription, event);
    await this.addonsService.syncFromSubscription(subscription);
  }

  /**
   * Add-on provisioning path. Reads `metadata.tenantId`,
   * `metadata.addOnKey` and the Stripe SubscriptionItem itself.
   * Idempotent (the service uses upsert on (tenantId, addOnId)).
   */
  private async handleAddonSubscription(
    subscription: Stripe.Subscription,
    event: 'created' | 'updated' | 'deleted',
  ) {
    const item = subscription.items?.data?.[0];
    const tenantId = subscription.metadata?.tenantId;
    const addOnKey =
      (item?.metadata?.addOnKey as string | undefined) ??
      (subscription.metadata?.addOnKey as string | undefined);
    if (!tenantId || !addOnKey) {
      this.logger.warn(
        `Addon subscription ${subscription.id} missing tenantId or addOnKey metadata`,
      );
      return;
    }

    if (event === 'deleted') {
      await this.addonsService.cancelFromStripe({
        tenantId,
        addOnKey,
        cancelledAt: new Date() });
      return;
    }

    // 'created' and 'updated' share the same upsert path. Stripe reuses
    // the same SubscriptionItem id across duplicates, so we store it.
    await this.addonsService.provisionFromStripe({
      tenantId,
      addOnKey,
      stripeSubscriptionItemId: item?.id ?? subscription.id,
      stripeSubscriptionId: subscription.id,
      monthlyPriceCents: item?.price?.unit_amount ?? null,
      status: addOnStatusFromStripe(subscription.status),
      // current_period_end lives on the subscription, not the item.
      // Stripe sends a Unix timestamp here (seconds).
      currentPeriodEnd:
        subscription.current_period_end && subscription.current_period_end > 0
          ? new Date(subscription.current_period_end * 1000)
          : null });
  }

  /**
   * Legacy path: tenant plan subscription. Kept verbatim from the
   * Sprint 2/2.2 rollout to keep grace-period / dunning logic intact.
   */
  private async handlePlanSubscription(
    subscription: Stripe.Subscription,
    event: 'created' | 'updated' | 'deleted',
  ) {
    const tenantId = subscription.metadata?.tenantId;
    if (!tenantId) {
      this.logger.log(
        `[WebhooksController] ${event} subscription ${subscription.id} has no tenantId metadata`,
      );
      return;
    }

    // A paid subscription activates the plan. 'created' used to only log,
    // so an account that paid stayed in trial and the trial-expiry job
    // cancelled it when the 14 days ran out.
    const activation = activationFromSubscription(subscription);
    if (activation) {
      await this.activatePlan(activation);
      return;
    }

    this.logger.log(
      `[WebhooksController] Subscription status for tenant ${tenantId}: ${subscription.status}`,
    );

    // No catch: a database error fails the event, so processStripeEvent
    // releases it and Stripe retries (B4). The read-only email swallows
    // its own errors.
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, subscriptionStatus: true, stripeSubscriptionId: true, courtesyUntil: true } });
    if (!tenant) return;

    if (subscription.status === 'active') {
      if (
        tenant.subscriptionStatus === 'past_due' ||
        tenant.subscriptionStatus === 'suspended'
      ) {
        await this.prisma.tenant.update({
          where: { id: tenantId },
          data: {
            subscriptionStatus: 'active',
            paymentFailedAt: null,
            gracePeriodEndsAt: null,
            readOnlyUntil: null } });
        this.logger.log(
          `Recovered tenant ${tenantId} via subscription update: ${tenant.subscriptionStatus} -> active`,
        );
      }
    } else if (subscription.status === 'canceled') {
      // An older subscription ending (the salon has since paid for
      // another one) must not lock the account or email the owner. Nor one
      // that is no longer the salon's: "Suspender" cancels it and
      // "Reactivar" or "Cortesía" lets go of it, and Stripe's notice may
      // arrive after that.
      const letGo =
        !tenant.stripeSubscriptionId && (tenant.subscriptionStatus === 'trialing' || !!tenant.courtesyUntil);
      if (letGo || (tenant.stripeSubscriptionId && tenant.stripeSubscriptionId !== subscription.id)) {
        this.logger.log(
          `Ignoring cancellation of ${subscription.id} for tenant ${tenantId}: its current subscription is ${tenant.stripeSubscriptionId ?? 'none'}`,
        );
        return;
      }
      // The end of a subscription the owner cancelled at the end of its
      // period (cancel_at_period_end) arrives here too: the salon kept
      // full access until now, and its 30 days of read-only start now.
      // Conditional, so a cancellation already applied here (an
      // immediate one) is neither re-stamped nor emailed twice.
      const readOnlyUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const { count } = await this.prisma.tenant.updateMany({
        where: { id: tenantId, subscriptionStatus: { not: 'cancelled' } },
        data: {
          subscriptionStatus: 'cancelled',
          cancelledAt: new Date(),
          subscriptionCancelAt: null,
          readOnlyUntil } });
      if (count === 1) {
        this.logger.log(
          `Tenant ${tenantId} marked cancelled via Stripe subscription update`,
        );
        await this.readOnlyNotices.notify(tenantId, 'cancelled', readOnlyUntil);
      }
    }
  }

  /**
   * Moves a tenant onto the plan it paid for: status active (trialing while
   * its free trial runs, see liveStatusFor), the plan and
   * number of locations from the checkout, and the Stripe ids that later
   * events (invoice.paid / payment_failed) look it up by. Idempotent:
   * checkout.session.completed and customer.subscription.created both
   * arrive for the same purchase.
   *
   * Only for the salon's own, live subscription. An event's object is a
   * snapshot from when it was sent, and Stripe neither orders events nor
   * stops retrying them, so the subscription is read again from Stripe and
   * the decision is made on what it is now:
   * - not active/trialing any more (cancelled, replaced), or another
   *   tenant's: stale, ignored;
   * - the salon's stored subscription, but the salon cancelled it: ignored
   *   (a cancelled Stripe subscription never comes back; reactivating goes
   *   through a new checkout, which is a new subscription);
   * - another subscription while the stored one still bills: a duplicate
   *   (two checkouts opened side by side). The stored one is kept (plan
   *   changes and add-on items live on it) and the newcomer is cancelled in
   *   Stripe so it stops charging; its first invoice is logged for a manual
   *   refund;
   * - otherwise (the same subscription, no stored one, or the stored one is
   *   dead): applied.
   * Without a Stripe client (the unsigned dev/test path) the event's own
   * snapshot is used, with the same rules.
   */
  /** Stripe's livemode for the keys in force; null without keys. */
  private livemode(): boolean | null {
    return livemodeOf(this.platformStripe?.mode?.() ?? 'none');
  }

  /** Whether it was applied: false for a stale event, a duplicate or an unknown salon. */
  private async activatePlan(activation: PlanActivation | null): Promise<boolean> {
    if (!activation) return false;
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: activation.tenantId },
      select: { id: true, subscriptionStatus: true, stripeSubscriptionId: true, trialEnd: true },
    });
    if (!tenant) {
      this.logger.warn(`Plan activation for unknown tenant ${activation.tenantId}`);
      return false;
    }

    const stripe = this.platformStripe?.client() ?? null;
    let current: PlanActivation = activation;
    if (stripe && activation.subscriptionId) {
      const live = await this.retrieveSubscription(stripe, activation.subscriptionId);
      const fromLive = live ? activationFromSubscription(live) : null;
      if (!fromLive || fromLive.tenantId !== tenant.id) {
        this.logger.log(
          `Ignoring stale activation of ${activation.subscriptionId} for tenant ${tenant.id}: it is ${live?.status ?? 'gone'} in Stripe`,
        );
        return false;
      }
      current = {
        ...fromLive,
        plan: fromLive.plan ?? activation.plan,
        locations: fromLive.locations ?? activation.locations,
        customerId: fromLive.customerId ?? activation.customerId,
      };
    }

    const subscriptionId = current.subscriptionId;
    const stored = tenant.stripeSubscriptionId;
    if (subscriptionId && stored === subscriptionId) {
      if (tenant.subscriptionStatus === 'cancelled') {
        this.logger.error(
          `Not reactivating tenant ${tenant.id}: the salon cancelled subscription ${subscriptionId}, which ${stripe ? 'Stripe still reports as live' : 'this event reports as active'}; check it in the Stripe dashboard`,
        );
        return false;
      }
    } else if (subscriptionId && stored && tenant.subscriptionStatus !== 'cancelled') {
      const storedSubscription = stripe ? await this.retrieveSubscription(stripe, stored) : null;
      const storedLive = stripe
        ? !!storedSubscription && activationFromSubscription(storedSubscription) !== null
        : true;
      if (storedLive) {
        await this.cancelDuplicate(stripe, tenant.id, subscriptionId, stored);
        return false;
      }
    }

    // Subscribed during the free trial: it stays in the trial (Pro) until
    // the trial ends, and only then becomes active (B6).
    const status = liveStatusFor(tenant, current, new Date());
    await this.prisma.tenant.update({
      where: { id: tenant.id },
      data: {
        subscriptionStatus: status,
        ...(status === 'trialing' && current.trialEnd ? { trialEnd: current.trialEnd } : {}),
        ...(current.periodStart ? { currentPeriodStart: current.periodStart } : {}),
        ...(current.periodEnd ? { currentPeriodEnd: current.periodEnd } : {}),
        // Cancelled at the end of the period (or the cancellation undone).
        ...(current.cancelAt !== undefined ? { subscriptionCancelAt: current.cancelAt } : {}),
        ...(current.plan ? { plan: current.plan as any } : {}),
        ...(current.locations ? { maxLocations: current.locations } : {}),
        // With the mode they belong to (that of the keys in force: events of
        // the other mode are not applied), so a switch of modes creates new
        // ones instead of reusing these (P2).
        ...(current.customerId ? { stripeCustomerId: current.customerId, stripeCustomerLivemode: this.livemode() } : {}),
        ...(subscriptionId ? { stripeSubscriptionId: subscriptionId, stripeSubscriptionLivemode: this.livemode() } : {}),
        paymentFailedAt: null,
        gracePeriodEndsAt: null,
        readOnlyUntil: null,
        cancelledAt: null,
      },
    });
    this.logger.log(
      `Tenant ${tenant.id}: ${tenant.subscriptionStatus} -> ${status} on plan ${current.plan ?? '(unchanged)'}`,
    );
    return true;
  }

  /** The subscription as Stripe has it now; null when Stripe has no such subscription. */
  private async retrieveSubscription(stripe: Stripe, id: string): Promise<Stripe.Subscription | null> {
    try {
      return await stripe.subscriptions.retrieve(id);
    } catch (err) {
      if ((err as { code?: string })?.code === 'resource_missing') return null;
      // Anything else (Stripe unreachable): fail the event so Stripe retries it.
      throw err;
    }
  }

  /** A second plan subscription for a salon whose stored one still bills. */
  private async cancelDuplicate(
    stripe: Stripe | null,
    tenantId: string,
    duplicateId: string,
    keptId: string,
  ) {
    if (!stripe) {
      this.logger.error(
        `Tenant ${tenantId} has a second plan subscription ${duplicateId} besides ${keptId}; not applied (no Stripe client here: cancel it by hand)`,
      );
      return;
    }
    try {
      await stripe.subscriptions.cancel(duplicateId);
      this.logger.error(
        `Tenant ${tenantId} paid a second plan subscription ${duplicateId} besides ${keptId}: cancelled it in Stripe; refund its first invoice by hand`,
      );
    } catch (err) {
      this.logger.error(
        `Tenant ${tenantId} has a second plan subscription ${duplicateId} besides ${keptId} and cancelling it failed: ${(err as Error).message}; cancel and refund it by hand`,
      );
    }
  }

  // Database errors in the two invoice handlers are not caught: they fail
  // the event, processStripeEvent releases it and Stripe retries it (B4).
  // Only the email to the owner is allowed to fail quietly.
  /**
   * The console's copy of the invoice (subscription-invoices.ts). It never
   * holds up the event: the salon's state matters more than the report, and a
   * gap is filled from the console's sync.
   */
  private async keepInvoiceCopy(
    invoice: Stripe.Invoice,
    outcome: 'paid' | 'failed',
    tenant: { id: string; name: string } | null,
  ) {
    try {
      await recordSubscriptionInvoice(this.prisma as any, invoice, outcome, tenant);
    } catch (err) {
      this.logger.error(`Could not keep the copy of invoice ${invoice?.id}: ${(err as Error).message}`);
    }
  }

  private async handleChargeRefunded(charge: Stripe.Charge) {
    try {
      const n = await recordChargeRefund(this.prisma as any, charge);
      if (n > 0) this.logger.log(`Refund of charge ${charge.id} noted on ${n} invoice(s)`);
    } catch (err) {
      this.logger.error(`Could not note the refund of charge ${charge?.id}: ${(err as Error).message}`);
    }
  }

  private async handleInvoicePaid(invoice: Stripe.Invoice) {
    console.log(`[WebhooksController] Invoice paid: ${invoice.id}`);

    const customerId =
      typeof invoice.customer === "string"
        ? invoice.customer
        : invoice.customer?.id;
    if (!customerId) {
      this.logger.warn(
        `Invoice ${invoice.id} has no customer id; skipping recovery.`,
      );
      return;
    }

    const tenant = await this.prisma.tenant.findFirst({
      where: { stripeCustomerId: customerId },
      select: { id: true, name: true, subscriptionStatus: true } });
    await this.keepInvoiceCopy(invoice, 'paid', tenant);
    if (!tenant) {
      this.logger.warn(
        `No Tenant found for Stripe customer ${customerId}; skipping recovery.`,
      );
      return;
    }

    // D2: the first invoice with money in it marks the salon as one that
    // has paid (its trial-only email cap no longer applies).
    // Only the update that sets it records `subscription_started`, so a
    // repeated or later invoice never records it again.
    if ((invoice.amount_paid ?? 0) > 0) {
      const first = await this.prisma.tenant.updateMany({
        where: { id: tenant.id, firstPaidAt: null },
        data: { firstPaidAt: new Date() },
      });
      if (first?.count === 1) {
        this.events?.record(PRODUCT_EVENTS.SUBSCRIPTION_STARTED, tenant.id, {
          invoiceId: invoice.id,
          amountPaidCents: invoice.amount_paid,
          currency: invoice.currency,
        });
      }
      // Its first payment also earns the free month of the salon that
      // recommended it. Never holds up the event: the hourly sweep repeats it.
      await this.referrals?.settle(tenant.id).catch((err: Error) =>
        this.logger.error(`Referral reward of ${tenant.id} left for the sweep: ${err.message}`),
      );
    }

    // Sprint 2 / 2.2 — a successful payment after past_due /
    // suspended clears the grace state and reactivates the tenant.
    // Skip if the tenant is in a different terminal state (cancelled,
    // trialing) so we never overwrite an intentional SaaS-admin
    // suspension or a fresh trial. Done before the wallet credit below:
    // it is idempotent, so a retry after a failed credit repeats it
    // harmlessly, while the credit is not repeated once it succeeded.
    if (
      tenant.subscriptionStatus === "past_due" ||
      tenant.subscriptionStatus === "suspended"
    ) {
      await this.prisma.tenant.update({
        where: { id: tenant.id },
        data: {
          subscriptionStatus: "active",
          paymentFailedAt: null,
          gracePeriodEndsAt: null,
          readOnlyUntil: null } });
      this.logger.log(
        `Recovered tenant ${tenant.name} (${tenant.id}) from ${tenant.subscriptionStatus} → active after invoice ${invoice.id}`,
      );
    }

    // P2A-receptionist-v2 — handle metered `message_bundles` top-ups.
    // The Stripe invoice's line items include a per-bundle quantity;
    // we only credit the wallet for items that map to the
    // `message_bundles` add-on key.
    const lines = invoice.lines?.data ?? [];
    for (const line of lines) {
      if (line.metadata?.kind !== 'addon') continue;
      if (line.metadata?.addOnKey !== 'message_bundles') continue;
      // The metered quantity is the *units* of credit the customer
      // bought. We round to the nearest integer.
      const qty = line.quantity ?? 0;
      if (qty > 0) {
        await this.messageBundles.creditTopUp({
          tenantId: tenant.id,
          credits: Math.floor(qty),
          source: 'stripe',
          stripeInvoiceId: invoice.id });
        this.logger.log(
          `message_bundles topup tenant=${tenant.id} credits=${Math.floor(qty)} invoice=${invoice.id}`,
        );
      }
    }
  }

  private async handleInvoicePaymentFailed(invoice: Stripe.Invoice) {
    console.log(`[WebhooksController] Invoice payment failed: ${invoice.id}`);

    const customerId =
      typeof invoice.customer === "string"
        ? invoice.customer
        : invoice.customer?.id;
    if (!customerId) {
      this.logger.warn(
        `Invoice ${invoice.id} has no customer id; skipping payment-failed handling.`,
      );
      return;
    }

    const tenant = await this.prisma.tenant.findFirst({
      where: { stripeCustomerId: customerId },
      select: {
        id: true,
        name: true,
        subscriptionStatus: true,
        paymentFailedAt: true } });
    await this.keepInvoiceCopy(invoice, 'failed', tenant);
    if (!tenant) {
      this.logger.warn(
        `No Tenant found for Stripe customer ${customerId}; skipping payment-failed handling.`,
      );
      return;
    }

    // The first charge of a plan being contracted: nothing was contracted,
    // and Stripe's page has just told her to try another card. "No hemos
    // podido cobrar tu suscripción" spoke of one she does not have.
    if (invoice.billing_reason === "subscription_create") {
      this.logger.log(`First payment of a new subscription rejected for tenant ${tenant.id}; nothing to do`);
      return;
    }

    // A grace window opens only from a working account (active or in its
    // trial). Stripe keeps retrying a failed invoice for weeks: a retry
    // that fails after the grace ran out (suspended) or after the account
    // ended (cancelled) only emails the owner again; it used to put the
    // salon back in past_due with 7 fresh days of full access (B3).
    // Inside an open window (past_due) the original window is kept, so
    // retries never push the suspension forward.
    const status = tenant.subscriptionStatus;
    if (status === "active" || status === "trialing") {
      const now = new Date();
      const gracePeriodEndsAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      await this.prisma.tenant.update({
        where: { id: tenant.id },
        data: {
          subscriptionStatus: "past_due",
          paymentFailedAt: now,
          gracePeriodEndsAt } });
      this.logger.log(
        `Started 7-day grace for tenant ${tenant.name} (${tenant.id}); gracePeriodEndsAt=${gracePeriodEndsAt.toISOString()}`,
      );
    } else {
      this.logger.log(
        `Payment failed again for tenant ${tenant.name} (${tenant.id}) while ${status}; status unchanged`,
      );
    }

    // Notify the tenant owner on every failure so they're
    // repeatedly reminded, not just on the first.
    const owner =
      (await this.prisma.user.findFirst({
        where: { tenantId: tenant.id, role: "owner" },
        select: { email: true, firstName: true } })) ??
      (await this.prisma.user.findFirst({
        where: { tenantId: tenant.id, isActive: true },
        orderBy: { createdAt: "asc" },
        select: { email: true, firstName: true } }));

    if (!owner?.email) {
      this.logger.warn(
        `Tenant ${tenant.id} (${tenant.name}) has no owner email; skipping payment-failed notification.`,
      );
      return;
    }

    const baseUrl = appBaseUrl((k) => this.configService.get<string>(k));

    const amountDue =
      typeof invoice.amount_due === "number"
        ? invoice.amount_due / 100
        : 0;
    const retryDate = invoice.next_payment_attempt
      ? new Date(invoice.next_payment_attempt * 1000)
      : undefined;

    try {
      await this.email.sendPaymentFailed({
        to: owner.email,
        tenantName: tenant.name,
        amount: amountDue,
        // The Stripe invoice's own currency, not the salon's old Moneda setting.
        currency: (invoice.currency || PLATFORM_BILLING_CURRENCY).toUpperCase(),
        retryDate,
        updatePaymentUrl: `${baseUrl.replace(/\/+$/, "")}/dashboard/billing` });
    } catch (err) {
      // An email failure must not fail the event: the state above is
      // already applied, and a retry would only send the email again.
      this.logger.error(
        `Failed to send payment-failed email for invoice ${invoice.id}: ${(err as Error).message}`,
      );
    }
  }
}
