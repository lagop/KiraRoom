import { randomUUID } from "node:crypto";
import { Injectable, Logger, Optional } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { AppointmentsService } from "../appointments/appointments.service";
import { deleteAppointmentRow } from "../appointments/appointment-delete";
import { OnlineBookingPaymentService } from "../appointments/online-booking-payment.service";
import { appointmentCancelToken } from "../appointments/public-cancel-link";
import { RedisService } from "../common/cache/redis.service";
import { MonitoredJob } from "../common/ops-alerts/ops-alert-sink";
import { OpsAlertService } from "../common/ops-alerts/ops-alert.service";
import { scrubText } from "../common/ops-alerts/scrub-text";
import { placeholderEmail } from "../common/placeholder-email";
import { PrismaService } from "../common/prisma/prisma.service";
import { runUnscoped } from "../common/tenancy/tenant.context";
import { salonPublicUrlFromEnv } from "../web-domain/public-url";
import { WatchLogService } from "./watch-log.service";

const DAY_MS = 86_400_000;
/** Far enough not to take a time somebody is about to want. */
const FIRST_DAY = 2;
const DAYS_TRIED = 12;
const PAGE_TIMEOUT_MS = 20_000;
const RETRY_AFTER_MS = 5_000;
export const PROBE_CLIENT_EMAIL = placeholderEmail("reserva-automatica");

/** The slug of KiraRoom's own test salon; empty, the probe is off. */
export function probeSalon(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.BOOKING_PROBE_SALON?.trim().toLowerCase() || null;
}

/** Which part of the booking failed, for the alert. */
class StepError extends Error {
  constructor(step: string, cause: unknown) {
    super(`${step}: ${scrubText(cause instanceof Error ? cause.message : String(cause), 400)}`);
  }
}

/**
 * Every three hours, the booking a client would make, in KiraRoom's own test
 * salon: opens its page, looks for a free time, books it, cancels it with
 * the link she would get, and deletes it. A web that takes no bookings is
 * silent: clients leave, and the salon thinks it is a quiet day.
 *
 * It books as a test client (isTest), so nothing is sent to anybody, it
 * counts nowhere, and no time of the salon stays taken. No payment: a salon
 * that asks for one to book cannot be the test one.
 */
@Injectable()
export class BookingProbeService {
  private readonly logger = new Logger(BookingProbeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly appointments: AppointmentsService,
    private readonly payments: OnlineBookingPaymentService,
    private readonly alerts: OpsAlertService,
    private readonly log: WatchLogService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  @Cron("7 */3 * * *")
  @MonitoredJob("BookingProbeService.everyThreeHours")
  async everyThreeHours(): Promise<void> {
    const slug = probeSalon();
    if (!slug) return;
    // One instance only: two at once would fight for the same time.
    if (this.redis && !(await this.redis.setIfAbsent("booking-probe:running", "1", 600))) return;
    await this.check(slug);
  }

  /** Tries twice, so a deploy in the middle is not an alert. True when a booking can be made. */
  async check(slug: string, wait: number = RETRY_AFTER_MS): Promise<boolean> {
    let failure: Error | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, wait));
      try {
        await runUnscoped(() => this.book(slug));
        await this.log.record("booking_probe", { at: new Date().toISOString(), ok: true });
        return true;
      } catch (err) {
        failure = err as Error;
        this.logger.warn(`Test booking in ${slug} failed (attempt ${attempt + 1}): ${failure.message}`);
      }
    }
    const detail = failure!.message;
    await this.log.record("booking_probe", { at: new Date().toISOString(), ok: false, detail });
    await this.alerts.notify(
      "test_booking",
      slug,
      [
        "La reserva de prueba que se hace sola cada tres horas no ha podido completarse, en dos intentos.",
        "",
        `Dónde ha fallado: ${detail}`,
        "",
        "Puede que las clientas tampoco puedan reservar. Prueba a reservar a mano en la web de un salón.",
      ].join("\n"),
    );
    return false;
  }

  private async book(slug: string): Promise<void> {
    const tenant = await this.prisma.tenant.findFirst({
      where: { slug, deletedAt: null },
      select: { id: true, slug: true },
    });
    if (!tenant) throw new StepError("Buscar el salón de prueba", new Error(`no existe «${slug}»`));

    await step("Abrir la página del salón", () => openPage(salonPublicUrlFromEnv(tenant.slug, null)));

    const service = await this.prisma.service.findFirst({
      where: { tenantId: tenant.id, isActive: true, isOnlineBookable: true },
      orderBy: [{ duration: "asc" }, { createdAt: "asc" }],
      select: { id: true },
    });
    if (!service) throw new StepError("Elegir servicio", new Error("el salón de prueba no ofrece ninguno en la web"));
    const clientInfo = { firstName: "Reserva", lastName: "automática", email: PROBE_CLIENT_EMAIL };
    const plan = await step("Elegir servicio", () => this.payments.plan(tenant.id, { serviceId: service.id, clientInfo }));
    if (plan) throw new StepError("Elegir servicio", new Error("el salón de prueba pide pagar al reservar: quítalo"));

    const slot = await step("Buscar hora libre", () => this.freeSlot(tenant.id, service.id));
    const clientId = await step("Preparar la clienta de prueba", () => this.testClient(tenant.id, clientInfo));

    const booked: { id: string } = await step("Reservar", () =>
      this.appointments.bookOnline(tenant.id, {
        serviceId: service.id,
        scheduledDate: slot.day,
        scheduledTime: slot.time,
        clientInfo,
        source: "online",
        requestId: randomUUID(),
      } as any),
    );
    try {
      const token = appointmentCancelToken(booked.id, process.env.JWT_SECRET ?? "");
      const after = await step("Anular con el enlace de la clienta", () => this.appointments.cancelFromLink(token));
      if (after?.state !== "cancelled") {
        throw new StepError("Anular con el enlace de la clienta", new Error(`la cita quedó «${after?.state ?? "sin encontrar"}»`));
      }
    } finally {
      // Only ever its own: the row must be the test client's.
      await step("Borrar la cita de prueba", async () => {
        const mine = await this.prisma.appointment.count({ where: { id: booked.id, tenantId: tenant.id, clientId } });
        if (mine === 1) await deleteAppointmentRow(this.prisma, booked.id);
      });
    }
  }

  private async freeSlot(tenantId: string, serviceId: string): Promise<{ day: string; time: string }> {
    for (let ahead = FIRST_DAY; ahead < FIRST_DAY + DAYS_TRIED; ahead++) {
      const day = new Date(Date.now() + ahead * DAY_MS).toISOString().slice(0, 10);
      const slots = await this.appointments.getAvailableSlots(tenantId, new Date(day), undefined, serviceId, undefined, undefined, {
        onlineWindow: true,
      });
      if (slots.length) return { day, time: slots[slots.length - 1].time };
    }
    throw new Error(`ninguna en los próximos ${FIRST_DAY + DAYS_TRIED} días`);
  }

  /** The same one every time, marked as a test before she books anything. */
  private async testClient(tenantId: string, info: { firstName: string; lastName: string; email: string }): Promise<string> {
    const found = await this.prisma.client.findFirst({ where: { tenantId, email: info.email }, select: { id: true, isTest: true } });
    if (found && !found.isTest) await this.prisma.client.update({ where: { id: found.id, tenantId }, data: { isTest: true } });
    if (found) return found.id;
    const made = await this.prisma.client.create({ data: { tenantId, ...info, status: "active", isTest: true }, select: { id: true } });
    return made.id;
  }
}

async function step<T>(name: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw err instanceof StepError ? err : new StepError(name, err);
  }
}

async function openPage(url: string): Promise<void> {
  const res = await fetch(url, { signal: AbortSignal.timeout(PAGE_TIMEOUT_MS), headers: { "user-agent": "KiraRoom booking probe" } });
  await res.arrayBuffer();
  if (!res.ok) throw new Error(`${url} respondió ${res.status}`);
}
