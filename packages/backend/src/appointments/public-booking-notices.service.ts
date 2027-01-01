import { Injectable, Logger, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../common/prisma/prisma.service";
import { RedisService } from "../common/cache/redis.service";
import { runUnscoped } from "../common/tenancy/tenant.context";
import { escapeHtml } from "../common/html-escape";
import { appBaseUrl } from "../common/app-base-url";
import { OpsAlertService } from "../common/ops-alerts/ops-alert.service";
import { EmailService } from "../notifications/services/email.service";
import { NotificationsService } from "../notifications/notifications.service";
import { clientText as t } from "../translations/client-texts";
import type { SalonDailyCap } from "./public-booking-caps";
import { addressesTried, salonBookingDay, type SalonBookingDay } from "./public-booking-day";

const DAY_SECONDS = 86_400;
/** A notice that could not be sent is tried again after this, not on every booking. */
const RETRY_SECONDS = 15 * 60;
const SALON_PATH = "/dashboard/appointments";

/**
 * Who is told that a salon is near or at its online bookings of the day
 * (public-booking-caps.ts), which used to cut them with only a log line:
 *
 *   high     half the cap: KiraRoom, with what helps to judge it. Nothing is cut;
 *   reached  clients are being refused: KiraRoom, and the salon (the panel's
 *            notices of its owner and admins, and an email to the owner).
 *
 * Once a day each per salon and cap: one raised from the console that fills
 * again is news. KiraRoom is not told about its own salons (Tenant.isInternal).
 * Never throws: a booking does not fail for a notice.
 */
@Injectable()
export class PublicBookingNoticesService {
  private readonly logger = new Logger(PublicBookingNoticesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly opsAlerts?: OpsAlertService,
  ) {}

  async notify(level: "high" | "reached", tenantId: string, cap: SalonDailyCap): Promise<void> {
    await this.once(`kiraroom:${level}`, tenantId, cap, () => this.tellKiraRoom(level, tenantId, cap));
    if (level === "reached") await this.once("salon", tenantId, cap, () => this.tellSalon(tenantId, cap));
  }

  private async once(who: string, tenantId: string, cap: SalonDailyCap, send: () => Promise<boolean>): Promise<void> {
    // Without Redis there is no telling whether it was sent: every refused
    // booking would write.
    if (!this.redis) return;
    const key = `pubbook:notice:${who}:${tenantId}:${cap.limit}`;
    try {
      if (!(await this.redis.setIfAbsent(key, "1", DAY_SECONDS))) return;
      const sent = await runUnscoped(send).catch((err: Error) => {
        this.logger.warn(`Online bookings notice (${who}) for salon ${tenantId} failed: ${err.message}`);
        return false;
      });
      if (!sent) await this.redis.set(key, "1", RETRY_SECONDS);
    } catch (err) {
      this.logger.warn(`Online bookings notice (${who}) for salon ${tenantId} failed: ${(err as Error).message}`);
    }
  }

  private async tellKiraRoom(level: "high" | "reached", tenantId: string, cap: SalonDailyCap): Promise<boolean> {
    if (!this.opsAlerts) return true;
    const salon = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true, isInternal: true },
    });
    if (!salon || salon.isInternal) return true;
    const day = await salonBookingDay(this.prisma, tenantId);
    const tried = await addressesTried(this.redis, tenantId);
    const link = `${this.base()}/saas/tenants/${tenantId}`;
    return this.opsAlerts.notify(
      level === "high" ? "online_bookings_high" : "online_bookings_stopped",
      `${salon.name}: ${day.made} de ${cap.limit}`,
      kiraRoomDetail(level, day, tried, link),
      `${tenantId}:${cap.limit}`,
    );
  }

  private async tellSalon(tenantId: string, cap: SalonDailyCap): Promise<boolean> {
    const managers = await this.prisma.user.findMany({
      where: { tenantId, role: { in: ["owner", "admin"] }, isActive: true },
      select: { id: true, email: true, role: true },
    });
    const title = t("notice.onlineBookings.reachedTitle");
    const message = t("notice.onlineBookings.reached", {
      count: cap.limit,
      email: this.config.get<string>("SUPPORT_EMAIL") || "info@kiraroom.com",
    });
    for (const m of managers) {
      await this.notifications
        .create({
          tenantId,
          userId: m.id,
          type: "system_alert" as any,
          title,
          message,
          data: { kind: "online_bookings_reached", url: SALON_PATH },
        })
        .catch((err: Error) => this.logger.warn(`Panel notice to user ${m.id} failed: ${err.message}`));
    }
    const owner = managers.find((m) => m.role === "owner");
    if (owner?.email) {
      const link = `${this.base()}${SALON_PATH}`;
      const res = await this.email.sendEmail({
        to: owner.email,
        subject: title,
        html: `<p>${escapeHtml(message)}</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
        text: `${message}\n\n${link}`,
        idempotencyKey: `online-bookings-reached:${tenantId}:${cap.limit}:${new Date().toISOString().slice(0, 10)}`,
      });
      // Not tried again: the panel already has it, and would get it twice.
      if (!res.success) this.logger.warn(`Online bookings email to salon ${tenantId} not sent: ${res.error}`);
    }
    return true;
  }

  private base(): string {
    return appBaseUrl((k) => this.config.get<string>(k));
  }
}

/** What KiraRoom reads. In Spanish, like every alert to the platform (ops-alert.service.ts). */
export function kiraRoomDetail(
  level: "high" | "reached",
  day: SalonBookingDay,
  tried: { today: number; yesterday: number } | null,
  link: string,
): string {
  const limit =
    day.override !== null
      ? `${day.limit}, puesto a mano en la consola (el automático sería ${day.automatic})`
      : `${day.limit}, el automático (profesionales activos: ${day.professionals})`;
  return [
    level === "high"
      ? "Ha llegado a la mitad de las reservas online que admite en 24 horas. Todavía no se ha cortado ninguna."
      : "Ha llegado al máximo de reservas online en 24 horas. Quien intenta reservar ahora ve un mensaje para que llame al salón. El salón también está avisado.",
    "",
    "En las últimas 24 horas:",
    `- Reservas online: ${day.made} (${day.lastHour} en la última hora)`,
    `- Límite: ${limit}`,
    `- Personas distintas: ${day.people} (nuevas en el salón: ${day.newPeople})`,
    `- Anuladas: ${day.cancelled}`,
    ...(tried ? [`- Conexiones distintas que lo han intentado: ${tried.today} hoy, ${tried.yesterday} ayer`] : []),
    "",
    "Parece demanda real si hay casi tantas personas y conexiones como reservas, y pocas anuladas.",
    "Parece un abuso si vienen de pocas conexiones, casi todas son personas nuevas o hay muchas seguidas.",
    "",
    `Para subir o bajar el límite de este salón: ${link}`,
  ].join("\n");
}
