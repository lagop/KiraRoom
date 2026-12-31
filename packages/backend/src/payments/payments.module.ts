import { forwardRef, Module } from "@nestjs/common";
import { ScheduleModule } from "@nestjs/schedule";
import { scheduleOptions } from "../common/scheduling";
import { PaymentsController } from "./payments.controller";
import { WebhooksController } from "./webhooks.controller";
import { ConnectWebhooksController } from "./connect-webhooks.controller";
import { AddOnsAdminController } from "./controllers/addons.controller";
import { TenantAddOnsController } from "./controllers/tenant-addons.controller";
import { PaymentsService } from "./payments.service";
import { PrismaModule } from "../common/prisma/prisma.module";
import { StripeService } from "./services/stripe.service";
import { ConnectAccountsService } from "./services/connect-accounts.service";
import { ConnectEventsService } from "./services/connect-events.service";
import { OnlinePaymentAlertsService } from "./services/online-payment-alerts.service";
import { WalletService } from "./services/wallet.service";
import { SubscriptionsService } from "./services/subscriptions.service";
import { AddOnsService } from "./services/addons.service";
import { MessageBundlesModule } from "../message-bundles/message-bundles.module";
import { BillingScheduler } from "./billing.scheduler";
import { TrialExpiryScheduler } from "./trial-expiry.scheduler";
import { GracePeriodScheduler } from "./grace-period.scheduler";
import { ReadOnlyNoticeService } from "./read-only-notice.service";
import { NotificationsModule } from "../notifications/notifications.module";
import { ProfessionalsModule } from "../professionals/professionals.module";
import { LoyaltyModule } from "../loyalty/loyalty.module";
import { PlatformModule } from "../platform/platform.module";
import { GiftCardsModule } from "../gift-cards/gift-cards.module";
import { AuditLogService } from "../saas/audit-log.service";
import { ReferralRewardsService } from "./services/referral-rewards.service";
import { ReferralsController } from "./controllers/referrals.controller";

@Module({
  imports: [
    PrismaModule,
    ProfessionalsModule,
    // Payments and refunds move loyalty points (PaymentsService.loyaltyAfter).
    LoyaltyModule,
    // A refund of a gift card payment goes back to the card (PaymentsService.refundPayment).
    GiftCardsModule,
    NotificationsModule,
    forwardRef(() => MessageBundlesModule),
    ScheduleModule.forRoot(scheduleOptions()),
    // KiraRoom's Stripe account, set in the platform console (else .env).
    PlatformModule,
  ],
  controllers: [PaymentsController, WebhooksController, ConnectWebhooksController, AddOnsAdminController, TenantAddOnsController, ReferralsController],
  providers: [
    PaymentsService,
    StripeService,
    ConnectAccountsService,
    ConnectEventsService,
    OnlinePaymentAlertsService,
    WalletService,
    SubscriptionsService,
    AddOnsService,
    BillingScheduler,
    TrialExpiryScheduler,
    GracePeriodScheduler,
    ReadOnlyNoticeService,
    ReferralRewardsService,
    // Wallet top-ups are audit-logged (WalletService.topUp).
    AuditLogService,
  ],
  exports: [
    PaymentsService,
    StripeService,
    ConnectAccountsService,
    // The appointments module registers the handler of online-booking payments here.
    ConnectEventsService,
    OnlinePaymentAlertsService,
    WalletService,
    SubscriptionsService,
    AddOnsService,
    // AppModule also mounts PaymentsController, which needs it.
    ReadOnlyNoticeService,
  ],
})
export class PaymentsModule {}
