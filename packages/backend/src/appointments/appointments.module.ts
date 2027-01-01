import { Module } from "@nestjs/common";
import { AppointmentsController } from "./appointments.controller";
import { PublicViewerModule } from "../common/tenancy/public-viewer.service";
import { AppointmentsService } from "./appointments.service";
import { AppointmentServicesController } from "./appointment-services.controller";
import { AppointmentServicesService } from "./appointment-services.service";
import { HomeSummaryService } from "./home-summary.service";
import { PublicAppointmentController } from "./public-appointment.controller";
import { PendingBookingExpiryScheduler } from "./pending-booking-expiry.scheduler";
import { OnlineBookingPaymentService } from "./online-booking-payment.service";
import { OnlinePaymentEventsBridge } from "./online-payment-events.bridge";
import { OnlinePaymentHoldScheduler } from "./online-payment-hold.scheduler";
import { PlatformModule } from "../platform/platform.module";
import { PaymentsModule } from "../payments/payments.module";
import { SalonBookingAlertsService } from "./salon-booking-alerts.service";
import { PublicBookingNoticesService } from "./public-booking-notices.service";
import { AnalyticsModule } from "../analytics/analytics.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { TranslationsModule } from "../translations/translations.module";
import { ConsentModule } from "../consent/consent.module";
import { RebookingModule } from "../rebooking/rebooking.module";
import { InvoicesModule } from "../invoices/invoices.module";
import { WaitListModule } from "../wait-list/wait-list.module";
import { LoyaltyModule } from "../loyalty/loyalty.module";
import { WhatsAppMessagingModule } from "../whatsapp/whatsapp-messaging.module";
import { PushModule } from "../push/push.module";

@Module({
  imports: [
    // Completing, paying or cancelling an appointment moves loyalty points.
    LoyaltyModule,
    // Confirmations, cancellations and changes through the salon's
    // WhatsApp Business number (approved templates).
    WhatsAppMessagingModule,
    PublicViewerModule,
    NotificationsModule,
    TranslationsModule,
    ConsentModule,
    RebookingModule,
    InvoicesModule,
    WaitListModule,
    // Inicio (HomeSummaryService): the location filter and today's occupancy, as in Analítica.
    AnalyticsModule,
    // Online payment when booking: the platform's Stripe keys, and the
    // connected-accounts webhook the payment events arrive on.
    PlatformModule,
    PaymentsModule,
    // The team's push notices (new booking, cancellation, change of time).
    PushModule,
  ],
  controllers: [AppointmentsController, AppointmentServicesController, PublicAppointmentController],
  providers: [
    AppointmentsService,
    AppointmentServicesService,
    HomeSummaryService,
    PendingBookingExpiryScheduler,
    SalonBookingAlertsService,
    PublicBookingNoticesService,
    OnlineBookingPaymentService,
    OnlinePaymentEventsBridge,
    OnlinePaymentHoldScheduler,
  ],
  exports: [AppointmentsService, AppointmentServicesService, HomeSummaryService, OnlineBookingPaymentService],
})
export class AppointmentsModule {}
