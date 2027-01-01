import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { SupportScopeGuard } from "./common/guards/support-scope.guard";
import { SaasOwnerTwoFactorGuard } from "./common/guards/saas-owner-two-factor.guard";
import { SentryExceptionFilter } from "./common/observability/sentry-exception.filter";
import { JwtModule } from "@nestjs/jwt";
import {
  parseJwtDuration,
  DEFAULT_ACCESS_TOKEN_SECONDS,
} from "./common/jwt-duration";
import { PassportModule } from "@nestjs/passport";
import { ThrottlerModule } from "@nestjs/throttler";
import { PrismaModule } from "./common/prisma/prisma.module";
import { TenancyModule } from "./common/tenancy/tenancy.module";
import { TelemetryModule } from "./common/telemetry/telemetry.module";
import { RedisModule } from "./common/cache/redis.module";
import { FeatureFlagModule } from "./common/feature-flags/feature-flag.module";
import { CommonModule } from "./common/common.module";
import { ObservabilityModule } from "./common/observability/observability.module";
import { AdminModule } from "./admin/admin.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { VirtualReceptionistModule } from "./virtual-receptionist/virtual-receptionist.module";
import { PlatformModule } from "./platform/platform.module";
import { AssistantModule } from "./assistant/assistant.module";
import { VoiceModule } from "./voice/voice.module";
import { WaitListModule } from "./wait-list/wait-list.module";
import { UpsellModule } from "./upsell/upsell.module";
import { MessageBundlesModule } from "./message-bundles/message-bundles.module";
import { ProfessionalsModule } from "./professionals/professionals.module";
import { TimeOffModule } from "./time-off/time-off.module";
import { PublicViewerModule } from "./common/tenancy/public-viewer.service";
import { PaymentsModule } from "./payments/payments.module";
import { PosModule } from "./pos/pos.module";
import { CommissionsModule } from "./commissions/commissions.module";
import { LoyaltyModule } from "./loyalty/loyalty.module";
import { AnalyticsModule } from "./analytics/analytics.module";
import { PromotionsModule } from "./promotions/promotions.module";
import { EmailCampaignsModule } from "./email-campaigns/email-campaigns.module";
import { SocialIntegrationsModule } from "./social-integrations/social-integrations.module";
import { AppointmentsModule } from "./appointments/appointments.module";
import { SaasModule } from "./saas/saas.module";
import { OwnerBriefingModule } from "./saas/briefing/owner-briefing.module";
import { AuditLogService } from "./saas/audit-log.service";
import { MultiLocationModule } from "./multi-location/multi-location.module";
import { WebDomainModule } from "./web-domain/web-domain.module";
import { WidgetModule } from "./widget/widget.module";
import { QrModule } from "./qr/qr.module";
import { ImportModule } from "./import/import.module";
import { IcsFeedsModule } from "./ics-feeds/ics-feeds.module";
import { ConsentModule } from "./consent/consent.module";
import { ReviewsModule } from "./reviews/reviews.module";
import { WhatsAppModule } from "./whatsapp/whatsapp.module";
import { OnboardingModule } from "./onboarding/onboarding.module";
import { RebookingModule } from "./rebooking/rebooking.module";
import { InvoicesModule } from "./invoices/invoices.module";
import { AccountingModule } from "./accounting/accounting.module";
import { GiftCardsModule } from "./gift-cards/gift-cards.module";
import { ExportsModule } from "./exports/exports.module";
import { SmsModule } from "./sms/sms.module";

// Controllers
import { AppController } from "./app.controller";
import { AuthController } from "./auth/auth.controller";
import { WebAddressController } from "./web-address/web-address.controller";
import { WebAddressService } from "./web-address/web-address.service";
import { AuthSessionsModule } from "./auth/sessions/auth-sessions.module";
import { DeviceSessionsModule } from "./auth/sessions/device-sessions.module";
import { SalonRetentionModule } from "./saas/retention/salon-retention.module";
import { SalonDeletionController } from "./saas/retention/salon-deletion.controller";
import { SupportAccessController, SupportAccessService } from "./auth/support-access/support-access.controller";
import { SalonDeletionService } from "./saas/retention/salon-deletion.service";
import { TwoFactorService } from "./auth/two-factor/two-factor.service";
import { AppointmentsController } from "./appointments/appointments.controller";
import { AppointmentServicesController } from "./appointments/appointment-services.controller";
import { ClientsController } from "./clients/clients.controller";
import { ServicesController } from "./services/services.controller";
import { PaymentsController } from "./payments/payments.controller";
import { CspReportController } from "./security/csp-report.controller";

// Services
import { AppService } from "./app.service";
import { AuthService } from "./auth/auth.service";
import { AppointmentServicesService } from "./appointments/appointment-services.service";
import { ClientsService } from "./clients/clients.service";
import { ServicesService } from "./services/services.service";

// Guards
import { ThrottlerBehindProxyGuard } from "./common/guards/throttler-behind-proxy.guard";
import { JwtStrategy } from "./auth/strategies/jwt.strategy";
import { JwtAuthGuard } from "./auth/guards/jwt-auth.guard";
import { PasswordResetService } from "./auth/password-reset.service";
import { DefaultPasswordSweepService } from "./auth/default-password-sweep.service";
import { TurnstileService } from "./auth/abuse/turnstile.service";
import { AuthRateLimitsService } from "./auth/abuse/auth-rate-limits.service";
import { RolesGuard } from "./auth/guards/roles.guard";
import { ReadOnlyTenantGuard } from "./common/guards/read-only-tenant.guard";
import { ClientErrorsModule } from "./client-errors/client-errors.module";
import { MonitoringModule } from "./monitoring/monitoring.module";
import { BugReportModule } from "./bug-reports/bug-report.module";
import { HelpModule } from "./help/help.module";
import { GrowthModule } from "./growth/growth.module";
import { InvitesModule } from "./saas/invites/invites.module";
import { PublicModule } from "./public-site/public.module";
// Last: it imports NotificationsModule, and loading that file first changes
// the order Node resolves the module graph in (a cycle then leaves
// OnboardingModule undefined at boot).
import { OpsAlertsModule } from "./common/ops-alerts/ops-alerts.module";

@Module({
  imports: [
    // Configuration
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ".env",
    }),

    // Refresh-token sessions (global: sign-in, refresh, invite acceptance)
    AuthSessionsModule,
    DeviceSessionsModule,

    // Passport
    PassportModule.register({ defaultStrategy: "jwt" }),

    // Per-request tenant context, consumed by the Prisma tenant-scope
    // extension. Must be registered so its middleware wraps every route.
    TenancyModule,

    // Activation-funnel telemetry (global provider).
    TelemetryModule,

    // Observability â€” correlation id middleware (paired with pino logger).
    ObservabilityModule,

    // JWT
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        secret: configService.get<string>("JWT_SECRET"),
        signOptions: {
          // Same parser as AuthService. This used to be
          // parseInt(JWT_EXPIRES_IN) * 60, which read "8h" as 8 minutes.
          expiresIn: parseJwtDuration(
            configService.get<string>("JWT_EXPIRES_IN"),
            DEFAULT_ACCESS_TOKEN_SECONDS,
          ),
        },
      }),
      inject: [ConfigService],
    }),

    // Prisma Database
    PrismaModule,

    // Common shared services (EncryptionService + HMAC helpers)
    CommonModule,

    // Redis-backed cache (RedisService is @Global() so any feature
    // module can inject it without re-importing). If the connection
    // fails the service degrades to an in-memory fallback transparently.
    RedisModule,

    // Plan / feature gating (global â€“ must come before feature-using modules)
    FeatureFlagModule,

    // Rate limiting, per client address (ThrottlerBehindProxyGuard). The
    // default is generous: a salon with several people behind one router
    // browses the panel from one address. Sensitive routes set their own.
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: 300,
      },
    ]),

    // Admin module
    AdminModule,

    // Notifications module
    NotificationsModule,
    // Emails the platform owner: AEAT rejections, failed jobs, bounce spikes (audit 8 D15).
    OpsAlertsModule,

    // Virtual Receptionist module
    VirtualReceptionistModule,
    PlatformModule,
    AssistantModule,
    // «Copiloto por voz»: off without VOICE_ENABLED.
    VoiceModule,
    // P2A-receptionist-advanced -- virtual wait-list and service upsell.
    WaitListModule,
    UpsellModule,
    // P2A-receptionist-v2 -- metered WhatsApp marketing + SMS via
    // pre-paid message bundles.
    MessageBundlesModule,
    // Professionals module
    ProfessionalsModule,
    TimeOffModule,
    PublicViewerModule,

    // Payments module
    PaymentsModule,

    // POS module
    PosModule,

    // Commissions module
    CommissionsModule,

    // Loyalty module
    LoyaltyModule,

    // Analytics module
    AnalyticsModule,

    // Promotions module
    PromotionsModule,

    // Email Campaigns module
    EmailCampaignsModule,

    // Social Integrations module
    SocialIntegrationsModule,

    // Appointments module
    AppointmentsModule,

    // SaaS Owner module
    SaasModule,
    OwnerBriefingModule,
    // Audit 7 D7: the retention job (warn, then anonymise, a salon that left).
    SalonRetentionModule,

    // Multi-location (plan Empresa)
    MultiLocationModule,

    // Add-on web_domain
    WebDomainModule,

    // P0 â€” Widget / QR / Import / Consent / Reviews / WhatsApp
    WidgetModule,
    QrModule,
    ImportModule,
    IcsFeedsModule,
    ConsentModule,
    ReviewsModule,
    WhatsAppModule,

    // P1 â€” Onboarding wizard + Rebooking
    OnboardingModule,
    RebookingModule,

    // P2A â€” Fiscal EspaÃ±a (Verifactu / TicketBAI / SII)
    InvoicesModule,

    // P2B â€” Accounting integrations (Holded / Sage)
    AccountingModule,

    // Gift cards (plan-gated feature, controller @Feature('gift_cards'))
    GiftCardsModule,

    // Exports (CSV + XLSX); no FeatureGuard so they stay reachable in cancelled/archived
    ExportsModule,

    // SMS controller (gated by @Feature('sms_notifications'))
    SmsModule,

    // Zero-budget launch â€” bug reports endpoint
    BugReportModule,
    ClientErrorsModule,
    MonitoringModule,
    HelpModule,
    GrowthModule,

    // Sprint 2 / Workstream 2.1 â€” self-serve tenant onboarding
    // (invite flow + accept-invite wizard + trial state machine)
    InvitesModule,

    // Public site resolution — `/public-site/page/:slug` (@Public)
    PublicModule,
  ],
  controllers: [
    AppController,
    AuthController,
    WebAddressController,
    // "Borrar mi salón" (Ajustes > Seguridad); needs TwoFactorService below.
    SalonDeletionController,
    SupportAccessController,
    AppointmentsController,
    AppointmentServicesController,
    ClientsController,
    ServicesController,
    PaymentsController,
    CspReportController,
  ],
  providers: [
    // 5xx and unexpected errors reach GlitchTip (audit 8 D6).
    {
      provide: APP_FILTER,
      useClass: SentryExceptionFilter,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerBehindProxyGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    // After JwtAuthGuard, so it sees the user. Deny by default: see RolesGuard.
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    // After RolesGuard: a salon without an active plan only reads.
    {
      provide: APP_GUARD,
      useClass: ReadOnlyTenantGuard,
    },
    // After JwtAuthGuard: a support session cannot pay, touch fiscal data,
    // passwords, 2FA, exports or delete the salon (audit 8 D1).
    {
      provide: APP_GUARD,
      useClass: SupportScopeGuard,
    },
    // After JwtAuthGuard: with SAAS_OWNER_2FA_REQUIRED=true, a platform
    // owner without 2FA can only set it up (audit 8 D15). Off by default.
    {
      provide: APP_GUARD,
      useClass: SaasOwnerTwoFactorGuard,
    },
    AppService,
    AuthService,
    WebAddressService,
    TwoFactorService,
    SalonDeletionService,
    SupportAccessService,
    PasswordResetService,
    DefaultPasswordSweepService,
    TurnstileService,
    AuthRateLimitsService,
    AuditLogService,
    ClientsService,
    AppointmentServicesService,
    ServicesService,
    JwtStrategy,
  ],
})
export class AppModule {}





