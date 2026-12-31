import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../common/prisma/prisma.service";
import { EmailService } from "../notifications/services/email.service";
import { appBaseUrl } from "../common/app-base-url";
import { JobFailures, MonitoredJob } from "../common/ops-alerts/ops-alert-sink";
import { isSalonLocalHour } from "../common/salon-clock";
import { salonToday } from "../analytics/analytics-metrics";
import { DEFAULT_COUNTRY_PACK } from "@kira/shared";
import { withinSendingHours } from "../onboarding/sending-hours";
import { TRIAL_GRACE_DAYS, trialAccessUntil } from "@kira/shared";
import { AppointmentSource } from "@prisma/client";
import { NOT_TEST_APPOINTMENT } from "../onboarding/test-booking";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Booked by the client herself, as in the activation funnel (CLIENT_BOOKING_SOURCES). */
const BOOKED_BY_CLIENT: AppointmentSource[] = [
  AppointmentSource.online,
  AppointmentSource.widget,
  AppointmentSource.instagram,
];
/** The hour, on the salon's clock, the T-3 and T-1 warnings go out. */
export const TRIAL_WARNING_LOCAL_HOUR = 9;
/**
 * What the query takes around the T-3 / T-1 thresholds: any hour of that
 * calendar day, a 25-hour one included. Which of them end exactly that day
 * is asked on the salon's calendar (calendarDaysLeft).
 */
const WINDOW_MS = 26 * 60 * 60 * 1000;

/**
 * Days on the salon's calendar until its trial ends: 1 is "mañana" whatever
 * the hours. Counted in hours, a trial ending at 21:30 was announced for
 * "mañana" that same morning.
 */
export function calendarDaysLeft(trialEnd: Date, now: Date, timeZone: string | null | undefined): number {
  const day = (d: Date) => {
    try {
      return salonToday(timeZone || DEFAULT_COUNTRY_PACK.defaultTimezone, d);
    } catch {
      return salonToday(DEFAULT_COUNTRY_PACK.defaultTimezone, d);
    }
  };
  return Math.round((Date.parse(day(trialEnd)) - Date.parse(day(now))) / DAY_MS);
}

/**
 * The margin's two emails share trial_notification_logs with T-3/T-1; its
 * `daysLeft` is then the day of the trial they are about, counted from
 * `trialEnd`: 0 = the trial has ended and the margin starts, minus the
 * margin = the margin ends (the last-day reminder). Unique per trialEnd as
 * T-3/T-1, so a trial extended from the console gets them again.
 */
export const GRACE_STARTED_LOG_DAYS = 0;
export const GRACE_LAST_DAY_LOG_DAYS = -TRIAL_GRACE_DAYS;
/** Each margin email goes out in the first run of its 24-hour window. */
const GRACE_WINDOW_MS = DAY_MS;

export type GraceNotice = "started" | "last_day";

/**
 * Which margin email a trialing salon is due now, if any: "started" in the
 * 24 hours after its trial ended, "last_day" in the 24 hours before its
 * margin ends. Pure, for the spec.
 */
export function graceNoticeDue(trialEnd: Date, now: Date): GraceNotice | null {
  const t = now.getTime();
  const end = trialEnd.getTime();
  const until = trialAccessUntil(trialEnd)!.getTime();
  if (end <= t && t < end + GRACE_WINDOW_MS && t < until) return "started";
  if (until - GRACE_WINDOW_MS <= t && t < until) return "last_day";
  return null;
}

/**
 * The length of a trial in whole days, from the signup to its end (the
 * console can create salons with trials other than 14 days). Undefined
 * when it cannot be told, and the email then leaves the length out.
 */
export function trialDaysOf(createdAt: Date | null | undefined, trialEnd: Date): number | undefined {
  if (!createdAt) return undefined;
  const days = Math.round((trialEnd.getTime() - createdAt.getTime()) / DAY_MS);
  return days > 0 ? days : undefined;
}

/**
 * Sprint 2 / Workstream 2.3 — daily trial-expiry warning cron.
 *
 * Scans for tenants with `subscriptionStatus='trialing'` whose
 * `trialEnd` falls three days or one day ahead on the salon's calendar
 * and emails the owner a reminder to add a payment method.
 *
 * Idempotency: the `TrialNotificationLog` table has a unique index
 * on (tenantId, daysLeft, trialEnd), so a re-run on the same day
 * (e.g. a deploy) cannot double-email.
 *
 * Runs every hour and takes the salons for which it is
 * TRIAL_WARNING_LOCAL_HOUR on their own clock: once a day each, in its own
 * morning. It used to run once at 07:00 UTC for everyone, which is 08:00 or
 * 09:00 in Madrid and the small hours anywhere west of it.
 *
 * The two emails of the margin after the trial (TRIAL_GRACE_DAYS) go out
 * hourly from sendGraceNotices, below.
 */
@Injectable()
export class TrialExpiryScheduler {
  private readonly logger = new Logger(TrialExpiryScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Override for testing. Lets specs freeze time so the test
   * doesn't flake on a wall-clock transition that crosses a day
   * boundary during the run.
   */
  protected now(): Date {
    return new Date();
  }

  @Cron(CronExpression.EVERY_HOUR)
  @MonitoredJob("TrialExpiryScheduler.sendTrialWarnings")
  async sendTrialWarnings(): Promise<void> {
    const now = this.now();
    const results = { t3: 0, t1: 0, skipped: 0, errors: 0 };
    const failures = new JobFailures("TrialExpiryScheduler.sendTrialWarnings");

    await this.sendForWindow(now, 3, WINDOW_MS, results, failures);
    await this.sendForWindow(now, 1, WINDOW_MS, results, failures);
    await failures.report();

    if (results.t3 + results.t1 + results.skipped + results.errors > 0) {
      this.logger.log(
        `Trial warnings: T-3 sent=${results.t3}, T-1 sent=${results.t1}, skipped=${results.skipped}, errors=${results.errors}`,
      );
    }
  }

  /**
   * The margin after the trial (TRIAL_GRACE_DAYS): an email once the trial
   * has ended ("tienes 3 días para elegir plan") and one the last day
   * ("mañana tu cuenta pasa a modo lectura"). Hourly, so a trial ending at
   * any hour gets the first in its first hour of the day (nobody is written to
   * at night: withinSendingHours, on the salon's clock); each is claimed in
   * trial_notification_logs before it is sent (once per salon and trial
   * end) and released if the send fails, so the next hour retries.
   *
   * Only salons still trialing with no plan chosen (no Stripe subscription),
   * not blocked, not deleted and not KiraRoom's own (isInternal).
   */
  @Cron(CronExpression.EVERY_HOUR)
  @MonitoredJob("TrialExpiryScheduler.sendGraceNotices")
  async sendGraceNotices(): Promise<void> {
    const now = this.now();
    // Both windows: trial ended in the last 24 hours, or margin ending in
    // the next 24 hours (trialEnd between now - margin and now - margin + 1 day).
    const graceMs = TRIAL_GRACE_DAYS * DAY_MS;
    const tenants = await this.prisma.tenant.findMany({
      where: {
        subscriptionStatus: "trialing",
        OR: [
          { trialEnd: { gt: new Date(now.getTime() - GRACE_WINDOW_MS), lte: now } },
          { trialEnd: { gt: new Date(now.getTime() - graceMs), lte: new Date(now.getTime() - graceMs + GRACE_WINDOW_MS) } },
        ],
        stripeSubscriptionId: null,
        deletedAt: null,
        blockedAt: null,
        isInternal: false,
      },
      select: { id: true, name: true, trialEnd: true, timezone: true },
    });

    let sent = 0;
    let errors = 0;
    const failures = new JobFailures("TrialExpiryScheduler.sendGraceNotices");
    for (const tenant of tenants) {
      if (!tenant.trialEnd) continue;
      const due = graceNoticeDue(tenant.trialEnd, now);
      if (!due || !withinSendingHours(now, tenant.timezone)) continue;
      try {
        if (await this.sendGraceOne({ ...tenant, trialEnd: tenant.trialEnd }, due, now)) sent++;
      } catch (err) {
        errors++;
        failures.add(`${due} ${tenant.id}`, err);
        this.logger.error(
          `Failed trial margin email (${due}) for ${tenant.name} (${tenant.id}): ${(err as Error).message}`,
        );
      }
    }
    await failures.report();
    if (sent + errors > 0) {
      this.logger.log(`Trial margin emails: sent=${sent}, errors=${errors}`);
    }
  }

  private async sendGraceOne(
    tenant: { id: string; name: string; trialEnd: Date; timezone?: string | null },
    due: GraceNotice,
    now: Date,
  ): Promise<boolean> {
    const owner = await this.prisma.user.findFirst({
      where: { tenantId: tenant.id, role: "owner", isActive: true },
      orderBy: { createdAt: "asc" },
      select: { email: true, firstName: true },
    });
    if (!owner?.email) {
      this.logger.warn(`Tenant ${tenant.id} (${tenant.name}) has no owner email; trial margin email (${due}) not sent.`);
      return false;
    }

    const daysLeft = due === "started" ? GRACE_STARTED_LOG_DAYS : GRACE_LAST_DAY_LOG_DAYS;
    // The claim: a second run, or a second instance, finds the row and stops.
    let claimId: string;
    try {
      const row = await this.prisma.trialNotificationLog.create({
        data: { tenantId: tenant.id, daysLeft, trialEnd: tenant.trialEnd },
        select: { id: true },
      });
      claimId = row.id;
    } catch (err) {
      if ((err as { code?: string })?.code === "P2002") return false;
      throw err;
    }

    const billingUrl = `${appBaseUrl((k) => this.config.get<string>(k)).replace(/\/+$/, "")}/dashboard/billing`;
    const accessUntil = trialAccessUntil(tenant.trialEnd)!;
    const timeZone = tenant.timezone || undefined;
    let result: { success: boolean; id?: string; error?: string; skipped?: boolean };
    try {
      result =
        due === "started"
          ? await this.email.sendTrialGraceStarted({
              to: owner.email,
              firstName: owner.firstName,
              tenantName: tenant.name,
              trialEnd: tenant.trialEnd,
              accessUntil,
              billingUrl,
              timeZone,
            })
          : await this.email.sendTrialGraceLastDay({
              to: owner.email,
              firstName: owner.firstName,
              tenantName: tenant.name,
              accessUntil,
              billingUrl,
              timeZone,
              now,
            });
    } catch (err) {
      await this.release(claimId);
      throw err;
    }
    if (result.skipped) {
      // A bounced address: kept as sent, so it is not retried every hour.
      this.logger.log(`Trial margin email (${due}) for tenant ${tenant.id} skipped (recipient bounced)`);
      return false;
    }
    if (!result.success) {
      await this.release(claimId);
      throw new Error(result.error || "send failed");
    }
    if (result.id) {
      await this.prisma.trialNotificationLog.update({ where: { id: claimId }, data: { resendId: result.id } });
    }
    return true;
  }

  /** What the salon did in its trial, for the T-3 email. Best effort: without it the email still goes. */
  private async trialFigures(tenantId: string): Promise<{ appointments: number; online: number } | undefined> {
    const where = { tenantId, ...NOT_TEST_APPOINTMENT, status: { notIn: ["cancelled" as const] } };
    try {
      const [appointments, online] = await Promise.all([
        this.prisma.appointment.count({ where }),
        this.prisma.appointment.count({ where: { ...where, source: { in: BOOKED_BY_CLIENT } } }),
      ]);
      return { appointments, online };
    } catch (err) {
      this.logger.warn(`Trial figures of ${tenantId} not read: ${(err as Error).message}`);
      return undefined;
    }
  }

  private async release(claimId: string): Promise<void> {
    await this.prisma.trialNotificationLog.delete({ where: { id: claimId } }).catch(() => undefined);
  }

  private async sendForWindow(
    now: Date,
    daysLeft: 1 | 3,
    windowMs: number,
    results: { t3: number; t1: number; skipped: number; errors: number },
    failures: JobFailures,
  ): Promise<void> {
    const lower = new Date(now.getTime() + (daysLeft * DAY_MS) - windowMs);
    const upper = new Date(now.getTime() + (daysLeft * DAY_MS) + windowMs);

    const tenants = await this.prisma.tenant.findMany({
      where: {
        subscriptionStatus: "trialing",
        trialEnd: { gte: lower, lte: upper },
        deletedAt: null,
        // Already subscribed during the trial: nothing to choose.
        stripeSubscriptionId: null,
      },
      select: {
        id: true,
        name: true,
        trialEnd: true,
        createdAt: true,
        timezone: true,
      },
    });

    for (const tenant of tenants) {
      if (!tenant.trialEnd) continue;
      // Each salon in its own morning, so once a day.
      if (!isSalonLocalHour(now, tenant.timezone, TRIAL_WARNING_LOCAL_HOUR)) continue;
      if (calendarDaysLeft(tenant.trialEnd, now, tenant.timezone) !== daysLeft) continue;
      try {
        await this.sendOne(tenant, daysLeft);
        if (daysLeft === 3) results.t3++;
        else results.t1++;
      } catch (err) {
        results.errors++;
        failures.add(`T-${daysLeft} ${tenant.id}`, err);
        this.logger.error(
          `Failed T-${daysLeft} trial-expiry email for ${tenant.name} (${tenant.id}): ${(err as Error).message}`,
        );
      }
    }
  }

  private async sendOne(
    tenant: {
      id: string;
      name: string;
      trialEnd: Date | null;
      createdAt?: Date | null;
      timezone?: string | null;
    },
    daysLeft: 1 | 3,
  ): Promise<void> {
    if (!tenant.trialEnd) return;

    // Idempotency: check the log table before sending. If we've
    // already sent this exact (tenant, daysLeft, trialEnd) combo,
    // bail. createMany with skipDuplicates below is the second line
    // of defence.
    const alreadySent = await this.prisma.trialNotificationLog.findUnique({
      where: {
        tenantId_daysLeft_trialEnd: {
          tenantId: tenant.id,
          daysLeft,
          trialEnd: tenant.trialEnd,
        },
      },
      select: { id: true },
    });
    if (alreadySent) {
      this.logger.debug(
        `T-${daysLeft} already sent for tenant ${tenant.id} trialEnd=${tenant.trialEnd.toISOString()}`,
      );
      return;
    }

    // Find the owner user (the original invitee).
    const owner = await this.prisma.user.findFirst({
      where: { tenantId: tenant.id, role: "owner" },
      select: { email: true },
    });
    if (!owner?.email) {
      this.logger.warn(
        `Tenant ${tenant.id} (${tenant.name}) has no owner email; skipping T-${daysLeft}.`,
      );
      return;
    }

    const upgradeUrl = `${appBaseUrl((k) => this.config.get<string>(k))}/dashboard/billing`;

    const sent = await this.email.sendTrialExpiry({
      to: owner.email,
      tenantName: tenant.name,
      daysLeft,
      trialEnd: tenant.trialEnd,
      upgradeUrl,
      trialDays: trialDaysOf(tenant.createdAt, tenant.trialEnd),
      timeZone: tenant.timezone || undefined,
      figures: daysLeft === 3 ? await this.trialFigures(tenant.id) : undefined,
    });

    if (sent.skipped) {
      this.logger.log(
        `T-${daysLeft} for tenant ${tenant.id} skipped (recipient bounced)`,
      );
      return;
    }

    // Record the send. createMany with skipDuplicates is idempotent
    // even under concurrent cron runs (e.g. a second instance on
    // failover).
    if (sent.success && sent.id) {
      await this.prisma.trialNotificationLog.create({
        data: {
          tenantId: tenant.id,
          daysLeft,
          trialEnd: tenant.trialEnd,
          resendId: sent.id,
        },
      });
    }
  }
}