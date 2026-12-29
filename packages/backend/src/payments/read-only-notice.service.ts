import { Injectable, Logger, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../common/prisma/prisma.service";
import { runUnscoped } from "../common/tenancy/tenant.context";
import { EmailService } from "../notifications/services/email.service";
import { appBaseUrl } from "../common/app-base-url";
import { SubscriptionsService } from "./services/subscriptions.service";

export type ReadOnlyReason = "trial_ended" | "cancelled";

/** A change to the salon's plan its owner gets in writing. */
export type PlanNoticeKind = "contracted" | "changed" | "cancel_scheduled" | "cancel_undone";

/**
 * Emails the owner the day their account becomes read-only because the
 * trial ended or the subscription was cancelled. (A failed payment has its
 * own email, sent by `GracePeriodScheduler`.)
 *
 * Callers send it only when they made the transition themselves, through a
 * conditional update that matched the row, so a re-run of the daily job or
 * a Stripe webhook arriving after a dashboard cancellation cannot send it
 * twice. Never throws: a failed email must not undo or block the change.
 */
@Injectable()
export class ReadOnlyNoticeService {
  private readonly logger = new Logger(ReadOnlyNoticeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
    @Optional() private readonly subscriptions?: SubscriptionsService,
  ) {}

  /** The salon's name, its owner's address and the billing page; null when there is nobody to write to. */
  private async addressee(tenantId: string, what: string) {
    const tenant = await runUnscoped(() =>
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true, deletedAt: true, timezone: true } }),
    );
    if (!tenant || tenant.deletedAt) return null;
    const owner = await runUnscoped(() =>
      this.prisma.user.findFirst({ where: { tenantId, role: "owner" }, select: { email: true } }),
    );
    if (!owner?.email) {
      this.logger.warn(`Tenant ${tenantId} (${tenant.name}) has no owner email; ${what} not sent.`);
      return null;
    }
    const baseUrl = appBaseUrl((k) => this.config.get<string>(k));
    return {
      to: owner.email,
      tenantName: tenant.name,
      billingUrl: `${baseUrl.replace(/\/+$/, "")}/dashboard/billing`,
      timeZone: tenant.timezone,
    };
  }

  /**
   * The owner contracted a plan, changed it, or cancelled it (or took that
   * back): the panel said so on screen and nothing was left in writing.
   * Never throws: the change is already made.
   */
  async notifyPlan(tenantId: string, kind: PlanNoticeKind): Promise<void> {
    try {
      const terms = await this.subscriptions?.planTerms(tenantId);
      if (!terms) return;
      const to = await this.addressee(tenantId, `plan notice (${kind})`);
      if (!to) return;
      const sent = await this.email.sendPlanNotice({
        ...to,
        kind,
        planName: terms.planName,
        monthlyCents: terms.monthlyCents,
        inTrial: !!terms.trialEnd,
        date: kind === "cancel_scheduled" ? terms.cancelAt : (terms.trialEnd ?? terms.periodEnd),
      });
      if (!sent.success && !sent.skipped) {
        this.logger.error(`Plan notice (${kind}) for tenant ${tenantId} not sent: ${sent.error}`);
      }
    } catch (err) {
      this.logger.error(`Plan notice (${kind}) for tenant ${tenantId} failed: ${(err as Error).message}`, (err as Error).stack);
    }
  }

  async notify(tenantId: string, reason: ReadOnlyReason, readOnlyUntil: Date): Promise<void> {
    try {
      const to = await this.addressee(tenantId, `read-only notice (${reason})`);
      if (!to) return;
      const sent = await this.email.sendAccountReadOnly({ ...to, reason, readOnlyUntil });
      if (!sent.success && !sent.skipped) {
        this.logger.error(`Read-only notice (${reason}) for tenant ${tenantId} not sent: ${sent.error}`);
      }
    } catch (err) {
      this.logger.error(
        `Read-only notice (${reason}) for tenant ${tenantId} failed: ${(err as Error).message}`,
        (err as Error).stack,
      );
    }
  }
}
