import { BadRequestException, ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as webpush from "web-push";
import { PrismaService } from "../common/prisma/prisma.service";
import { runUnscoped } from "../common/tenancy/tenant.context";
import { sessionRevocations } from "../auth/sessions/session-revocations";
import { isTestBooking } from "../onboarding/test-booking";
import { PushConfig, pushConfigFrom } from "./push-config";
import { isAllowedPushEndpoint } from "./push-endpoint";
import { appointmentPushPayload, PushEvent, PushPayload, PUSH_EVENTS, testPushPayload } from "./push-message";
import { isPushManager, pickPushRecipients, PushSubscriptionRow, SessionState } from "./push-recipients";

/** How long the push service may take before we give up on a device (ms). */
export const PUSH_SEND_TIMEOUT_MS = 5_000;
/** How long the push service keeps a notice for a device that is off (s). */
export const PUSH_TTL_SECONDS = 12 * 60 * 60;
/** Failed sends in a row (timeouts, 5xx) after which a device is dropped. */
export const MAX_PUSH_FAILURES = 10;

export interface PushPreferences {
  events: PushEvent[];
  salonWide: boolean;
  showDetails: boolean;
}

export interface PushSubscribeInput extends Partial<PushPreferences> {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  deviceLabel?: string | null;
}

export interface PushUser {
  id: string;
  tenantId: string;
  role: string;
  impersonatedBy?: string;
}

export interface AppointmentEventOptions {
  /** Whoever made the change, when it is a member of the team. */
  actorUserId?: string | null;
  /** Before a move. */
  oldDate?: Date | string | null;
  oldTime?: string | null;
}

type Sender = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: webpush.RequestOptions,
) => Promise<{ statusCode: number }>;

/** What turning notices on for a device sets when it does not say. */
export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  events: [...PUSH_EVENTS],
  salonWide: false,
  showDetails: false,
};

/**
 * Notices on the team's phones and browsers (web push, VAPID): a new
 * booking, a cancellation, a change of time. Free -- no Meta, Twilio or SMS
 * -- and private by default (push-message.ts).
 *
 * Sending never holds up or fails the booking that set it off: callers do
 * not await it, every error is logged here, each device gets a short timeout.
 */
@Injectable()
export class PushService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PushService.name);
  private readonly config: PushConfig;
  private stopListening: (() => void) | null = null;
  /** Replaced in specs; web-push's sender otherwise. */
  sender: Sender = (subscription, payload, options) => webpush.sendNotification(subscription, payload, options);

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    const config = pushConfigFrom((k) => configService.get<string>(k));
    if (config.enabled) {
      try {
        // Checks the keys and the subject; a bad pair switches push off
        // instead of failing every send.
        webpush.setVapidDetails(config.subject, config.publicKey!, config.privateKey!);
      } catch (err) {
        this.logger.error(`Web push disabled: the VAPID settings are not valid (${(err as Error).message})`);
        config.enabled = false;
      }
    }
    this.config = config;
  }

  onModuleInit(): void {
    // Every session of an account ended (logout everywhere, a new password,
    // the person deactivated or removed from the team): her devices stop.
    this.stopListening = sessionRevocations.on(({ userId }) =>
      userId ? this.forgetEndedForUser(userId).then(() => undefined) : undefined,
    );
  }

  onModuleDestroy(): void {
    this.stopListening?.();
  }

  get enabled(): boolean {
    return this.config.enabled;
  }

  publicConfig(): { enabled: boolean; publicKey: string | null } {
    return { enabled: this.config.enabled, publicKey: this.config.enabled ? this.config.publicKey : null };
  }

  // ------------------------------------------------------------ devices

  /** This device's choices, or null when it gets no notices from this account. */
  async current(user: PushUser, endpoint: string): Promise<(PushPreferences & { deviceLabel: string | null }) | null> {
    if (!isAllowedPushEndpoint(endpoint)) return null;
    const row = await this.prisma.pushSubscription.findFirst({
      where: { endpoint, userId: user.id, tenantId: user.tenantId },
      select: { events: true, salonWide: true, showDetails: true, deviceLabel: true },
    });
    if (!row) return null;
    return {
      events: row.events.filter((e): e is PushEvent => (PUSH_EVENTS as readonly string[]).includes(e)),
      salonWide: row.salonWide,
      showDetails: row.showDetails,
      deviceLabel: row.deviceLabel,
    };
  }

  /**
   * Turns notices on for this device, or changes its choices. A device has
   * one row: signing in on it with another account and turning notices on
   * moves the row to that account (the browser hands both the same address).
   */
  async subscribe(user: PushUser, input: PushSubscribeInput, sessionId: string | null): Promise<PushPreferences> {
    this.assertUsable(user);
    if (!isAllowedPushEndpoint(input.endpoint)) {
      throw new BadRequestException("Este navegador no ha dado una dirección de avisos válida.");
    }
    // Tied to this browser's session, so signing out of it stops the notices
    // (on a shared computer, the next person never gets them).
    if (!sessionId) {
      throw new BadRequestException("No hemos podido reconocer esta sesión. Cierra sesión, vuelve a entrar y activa los avisos.");
    }
    const owner = await this.prisma.user.findFirst({
      where: { id: user.id, tenantId: user.tenantId, isActive: true },
      select: { tokenVersion: true },
    });
    if (!owner) throw new ForbiddenException();
    const prefs = this.cleanPreferences(user, input);
    const data = {
      tenantId: user.tenantId,
      userId: user.id,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      deviceLabel: input.deviceLabel?.trim().slice(0, 80) || null,
      sessionId,
      tokenVersion: owner.tokenVersion,
      ...prefs,
      failureCount: 0,
    };
    // The endpoint may be another account's (or salon's) row on this same
    // device: replaced as a whole, so nothing of the previous one stays.
    await runUnscoped(() =>
      this.prisma.pushSubscription.upsert({
        where: { endpoint: input.endpoint },
        create: { endpoint: input.endpoint, ...data },
        update: data,
      }),
    );
    return prefs;
  }

  /** Turns notices off for this device (its own account's row only). */
  async unsubscribe(user: PushUser, endpoint: string): Promise<{ removed: boolean }> {
    if (!isAllowedPushEndpoint(endpoint)) return { removed: false };
    const { count } = await this.prisma.pushSubscription.deleteMany({
      where: { endpoint, userId: user.id, tenantId: user.tenantId },
    });
    return { removed: count > 0 };
  }

  /** "Enviar aviso de prueba" to this device. */
  async sendTest(user: PushUser, endpoint: string): Promise<{ sent: boolean }> {
    this.assertUsable(user);
    if (!isAllowedPushEndpoint(endpoint)) return { sent: false };
    const row = await this.prisma.pushSubscription.findFirst({
      where: { endpoint, userId: user.id, tenantId: user.tenantId },
      select: { id: true, endpoint: true, p256dh: true, auth: true, failureCount: true },
    });
    if (!row) return { sent: false };
    return { sent: await this.deliver(row, testPushPayload()) };
  }

  /**
   * After the account's sessions ended: drops its devices turned on before
   * (an older tokenVersion), or all of them if the person is no longer active.
   */
  async forgetEndedForUser(userId: string): Promise<number> {
    try {
      return await runUnscoped(async () => {
        const user = await this.prisma.user.findUnique({
          where: { id: userId },
          select: { isActive: true, tokenVersion: true },
        });
        const where =
          !user || !user.isActive ? { userId } : { userId, tokenVersion: { not: user.tokenVersion } };
        const { count } = await this.prisma.pushSubscription.deleteMany({ where });
        return count;
      });
    } catch (err) {
      this.logger.warn(`Push subscriptions of user ${userId} not cleaned up: ${(err as Error).message}`);
      return 0;
    }
  }

  // ------------------------------------------------------------ events

  /**
   * Tells the team's devices about a new booking, a cancellation or a change
   * of time. Never throws; returns how many devices accepted it.
   */
  async appointmentEvent(kind: PushEvent, appointmentId: string, opts: AppointmentEventOptions = {}): Promise<number> {
    if (!this.config.enabled) return 0;
    try {
      return await this.sendAppointmentEvent(kind, appointmentId, opts);
    } catch (err) {
      this.logger.warn(`Push ${kind} for appointment ${appointmentId} not sent: ${(err as Error).message}`);
      return 0;
    }
  }

  private async sendAppointmentEvent(kind: PushEvent, appointmentId: string, opts: AppointmentEventOptions): Promise<number> {
    const appointment: any = await runUnscoped(() =>
      (this.prisma.appointment.findUnique as any)({
        where: { id: appointmentId },
        select: {
          id: true,
          tenantId: true,
          isTest: true,
          scheduledDate: true,
          scheduledTime: true,
          serviceName: true,
          professionalId: true,
          client: { select: { firstName: true, lastName: true, isTest: true } },
          service: { select: { name: true } },
          professional: { select: { firstName: true, userId: true } },
          services: {
            select: { status: true, professional: { select: { userId: true } } },
          },
          tenant: { select: { timezone: true, deletedAt: true, blockedAt: true } },
        },
      }),
    );
    // The onboarding's test booking is nobody's news (onboarding/test-booking.ts).
    if (!appointment || appointment.tenant?.deletedAt || appointment.tenant?.blockedAt || isTestBooking(appointment)) {
      return 0;
    }

    const subscriptions: Array<PushSubscriptionRow & { endpoint: string; p256dh: string; auth: string; failureCount: number }> =
      await runUnscoped(() =>
        this.prisma.pushSubscription.findMany({
          where: { tenantId: appointment.tenantId },
          select: {
            id: true,
            userId: true,
            endpoint: true,
            p256dh: true,
            auth: true,
            events: true,
            salonWide: true,
            showDetails: true,
            sessionId: true,
            tokenVersion: true,
            failureCount: true,
            user: { select: { role: true, isActive: true, tokenVersion: true } },
          },
        }),
      );
    if (subscriptions.length === 0) return 0;

    const sessionIds = [...new Set(subscriptions.map((s) => s.sessionId).filter((id): id is string => !!id))];
    const sessions = new Map<string, SessionState>();
    if (sessionIds.length > 0) {
      const rows = await this.prisma.authSession.findMany({
        where: { id: { in: sessionIds } },
        select: { id: true, subjectId: true, revokedAt: true, expiresAt: true },
      });
      for (const r of rows) sessions.set(r.id, r);
    }

    // Her own: the appointment's professional and those of its live services
    // (a visit with several professionals is each one's).
    const ownUserIds = new Set<string>();
    if (appointment.professional?.userId) ownUserIds.add(appointment.professional.userId);
    for (const row of appointment.services ?? []) {
      if (row?.status !== "cancelled" && row?.professional?.userId) ownUserIds.add(row.professional.userId);
    }

    const plan = pickPushRecipients({
      subscriptions,
      kind,
      ownUserIds,
      actorUserId: opts.actorUserId ?? null,
      sessions,
      now: new Date(),
    });
    if (plan.stale.length > 0) {
      await runUnscoped(() => this.prisma.pushSubscription.deleteMany({ where: { id: { in: plan.stale } } })).catch(
        (err) => this.logger.warn(`Ended push subscriptions not removed: ${(err as Error).message}`),
      );
    }
    if (plan.send.length === 0) return 0;

    const timeZone = appointment.tenant?.timezone || "Europe/Madrid";
    const clientName = [appointment.client?.firstName, appointment.client?.lastName].filter(Boolean).join(" ").trim();
    const results = await Promise.all(
      plan.send.map(({ subscription, scope }) =>
        this.deliver(
          subscription as PushSubscriptionRow & { endpoint: string; p256dh: string; auth: string; failureCount: number },
          appointmentPushPayload({
            kind,
            scope,
            appointmentId: appointment.id,
            timeZone,
            scheduledDate: appointment.scheduledDate,
            scheduledTime: appointment.scheduledTime,
            oldDate: opts.oldDate ?? null,
            oldTime: opts.oldTime ?? null,
            showDetails: subscription.showDetails,
            clientName,
            serviceName: appointment.serviceName || appointment.service?.name || null,
            professionalFirstName: appointment.professional?.firstName ?? null,
          }),
        ),
      ),
    );
    return results.filter(Boolean).length;
  }

  /**
   * One notice to one device. 404/410: the browser dropped the subscription,
   * so the row goes. Other failures count; MAX_PUSH_FAILURES in a row drop it.
   */
  private async deliver(
    sub: { id: string; endpoint: string; p256dh: string; auth: string; failureCount: number },
    payload: PushPayload,
  ): Promise<boolean> {
    try {
      // web-push's timeout is per socket read; the whole send is capped too.
      const send = this.sender({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), {
        vapidDetails: {
          subject: this.config.subject,
          publicKey: this.config.publicKey!,
          privateKey: this.config.privateKey!,
        },
        TTL: PUSH_TTL_SECONDS,
        urgency: "high",
        timeout: PUSH_SEND_TIMEOUT_MS,
      });
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        send,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("push service timed out")), PUSH_SEND_TIMEOUT_MS * 2);
        }),
      ]).finally(() => clearTimeout(timer));
      await runUnscoped(() =>
        this.prisma.pushSubscription.updateMany({
          where: { id: sub.id },
          data: { lastSuccessAt: new Date(), failureCount: 0 },
        }),
      ).catch(() => undefined);
      return true;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await runUnscoped(() => this.prisma.pushSubscription.deleteMany({ where: { id: sub.id } })).catch(() => undefined);
        this.logger.log(`Push subscription ${sub.id} is gone (${status}): removed`);
        return false;
      }
      this.logger.warn(`Push to subscription ${sub.id} failed (${status ?? "no answer"}): ${(err as Error).message}`);
      const failures = (sub.failureCount ?? 0) + 1;
      await runUnscoped(() =>
        failures >= MAX_PUSH_FAILURES
          ? this.prisma.pushSubscription.deleteMany({ where: { id: sub.id } })
          : this.prisma.pushSubscription.updateMany({ where: { id: sub.id }, data: { failureCount: { increment: 1 } } }),
      ).catch(() => undefined);
      return false;
    }
  }

  // ------------------------------------------------------------ helpers

  private assertUsable(user: PushUser): void {
    if (!this.config.enabled) {
      throw new BadRequestException("Los avisos en el móvil no están disponibles ahora mismo.");
    }
    // Support (the platform owner inside a salon) never takes a salon's notices.
    if (user.impersonatedBy) throw new ForbiddenException("No disponible en modo soporte.");
  }

  /** Known events only, at least one; the whole salon only for owner and admins. */
  private cleanPreferences(user: PushUser, input: Partial<PushPreferences>): PushPreferences {
    const events = input.events
      ? PUSH_EVENTS.filter((e) => input.events!.includes(e))
      : [...DEFAULT_PUSH_PREFERENCES.events];
    if (events.length === 0) {
      throw new BadRequestException("Elige al menos un tipo de aviso, o desactiva los avisos en este dispositivo.");
    }
    return {
      events,
      salonWide: isPushManager(user.role) ? input.salonWide === true : false,
      showDetails: input.showDetails === true,
    };
  }
}
