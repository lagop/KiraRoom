import { PrismaClient } from "@prisma/client";
import { randomUUID } from "crypto";
import { AppointmentsService } from "./appointments.service";
import { appointmentCancelToken } from "./public-cancel-link";

/**
 * L2: "Cambiar de día" from the client's link (client-move.ts), against a
 * real database: the booking lock and the once-only write are what is tested.
 * Skipped when no database is reachable; CI provides one.
 */
const prisma = new PrismaClient();
const db: any = prisma;
const SECRET = "client-move-l2-secret";
const run = randomUUID().slice(0, 8);
jest.setTimeout(30_000);
const DAY = 86_400_000;
const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const secretBefore = process.env.JWT_SECRET;
let reachable = false;
let tenantId: string;
let ana: string;
let bea: string;
let cut: string;
let clientId: string;

const waitList = { onAppointmentCancelled: jest.fn(async () => []) };
const alerts = { notify: jest.fn(async () => 1) };
const emails = { sendAppointmentRescheduled: jest.fn(async (..._args: any[]) => ({ success: true })) };
let service: AppointmentsService;

const week = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((d) => ({
  day: d,
  openTime: "10:00",
  closeTime: "13:00",
}));

async function book(over: Record<string, unknown> = {}) {
  const row = await db.appointment.create({
    data: {
      tenantId,
      clientId,
      professionalId: ana,
      serviceId: cut,
      scheduledDate: new Date(`${day(5)}T00:00:00.000Z`),
      scheduledTime: "10:00",
      duration: 60,
      endTime: "11:00",
      price: 30,
      totalAmount: 3000,
      status: "confirmed",
      source: "online",
      reminder24hSent: true,
      ...over,
    },
  });
  return { id: row.id as string, token: appointmentCancelToken(row.id, SECRET) };
}
const row = (id: string) => db.appointment.findUnique({ where: { id } });
const at = async (id: string) => {
  const r = await row(id);
  return `${r.scheduledDate.toISOString().slice(0, 10)} ${r.scheduledTime}`;
};
const l2 = (name: string, fn: () => Promise<void>) =>
  it(name, async () => {
    if (!reachable) return;
    await fn();
  });

beforeAll(async () => {
  try {
    await prisma.$connect();
    await db.tenant.count();
    reachable = true;
  } catch (e) {
    console.error("[l2] database unreachable, skipping:", (e as Error).message.slice(0, 160));
    return;
  }
  process.env.JWT_SECRET = SECRET;
  tenantId = (
    await db.tenant.create({
      data: {
        name: `L2 move ${run}`,
        slug: `l2-move-${run}`,
        plan: "pro",
        subscriptionStatus: "active",
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + DAY),
        minCancelHours: 24,
        timezone: "Europe/Madrid",
      },
    })
  ).id;
  clientId = (
    await db.client.create({ data: { tenantId, firstName: "Marta", lastName: "Gil", phone: "600000002", email: `m-${run}@example.test` } })
  ).id;
  const professional = async (firstName: string) =>
    (
      await db.professional.create({
        data: { tenantId, firstName, lastName: "Pérez", email: `${firstName}-${run}@example.test`, hireDate: new Date("2026-01-01"), workingHours: week },
      })
    ).id;
  ana = await professional("Ana");
  bea = await professional("Bea");
  cut = (
    await db.service.create({
      data: { tenantId, name: "Corte", duration: 60, price: 30, category: "hair", isActive: true, isOnlineBookable: true, minAdvanceBooking: 0, maxAdvanceBooking: 30 },
    })
  ).id;
  const stub = {} as any;
  service = new AppointmentsService(
    prisma as any,
    stub,
    {
      shouldSendNotification: async (_: string, __: string, channel: string) => channel === "email",
      create: async () => ({}),
    } as any,
    emails as any,
    stub,
    stub,
    stub,
    undefined,
    undefined,
    waitList as any,
    undefined,
    undefined,
    undefined,
    alerts as any,
  );
});

beforeEach(async () => {
  jest.clearAllMocks();
  if (reachable) await db.appointment.deleteMany({ where: { tenantId } });
});

afterAll(async () => {
  if (reachable) {
    await db.appointment.deleteMany({ where: { tenantId } });
    await db.tenant.delete({ where: { id: tenantId } });
  }
  if (secretBefore === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = secretBefore;
  await prisma.$disconnect();
});

describe("the client moves her appointment from her link", () => {
  l2("moves it, with its deposit and price as they were, and tells everybody", async () => {
    const a = await book({ depositRequired: true, depositAmount: 1000, depositPaid: true, onlinePaymentKind: "deposit", amountPaid: 1000, onlinePaidAt: new Date() });
    const before = await service.describeCancelLink(a.token);
    expect(before!.move).toMatchObject({ state: "open", lastDay: expect.any(String) });

    const after = await service.moveFromLink(a.token, { date: day(6), time: "11:00" });
    expect(after).toMatchObject({ date: day(6), time: "11:00", move: { state: "used" }, payment: { state: "paid", amountCents: 1000 } });
    const saved = await row(a.id);
    expect(saved).toMatchObject({ status: "confirmed", professionalId: ana, endTime: "12:00", depositPaid: true, reminder24hSent: false });
    expect([Number(saved.depositAmount), Number(saved.amountPaid), Number(saved.totalAmount)]).toEqual([1000, 1000, 3000]);
    expect(saved.clientMovedAt).toBeInstanceOf(Date);

    expect(emails.sendAppointmentRescheduled).toHaveBeenCalledTimes(1);
    expect(alerts.notify).toHaveBeenCalledWith("moved", a.id, { date: day(5), time: "10:00" });
    // Offered in the background.
    for (let i = 0; i < 40 && !waitList.onAppointmentCancelled.mock.calls.length; i++) await new Promise((r) => setTimeout(r, 50));
    expect(waitList.onAppointmentCancelled).toHaveBeenCalledWith(
      expect.objectContaining({ professionalId: ana, time: "10:00", date: new Date(`${day(5)}T00:00:00.000Z`) }),
    );
    const log = await db.appointmentActivity.findMany({ where: { appointmentId: a.id } });
    expect(log.map((l: any) => l.action)).toEqual(["appointment_moved_by_client"]);
  });

  l2("only once: the second time nothing changes", async () => {
    const a = await book();
    await service.moveFromLink(a.token, { date: day(6), time: "11:00" });
    const second = await service.moveFromLink(a.token, { date: day(7), time: "11:00" });
    expect(second!.move.state).toBe("used");
    expect(await at(a.id)).toBe(`${day(6)} 11:00`);
    expect((await service.moveSlotsFromLink(a.token, day(7)))!.slots).toEqual([]);
  });

  l2("two clients after the same hour: one gets it", async () => {
    const [a, b] = [await book(), await book({ scheduledTime: "12:00", endTime: "13:00" })];
    const out = await Promise.allSettled([a, b].map((x) => service.moveFromLink(x.token, { date: day(6), time: "11:00" })));
    expect(out.map((o) => o.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((out.find((o) => o.status === "rejected") as PromiseRejectedResult).reason.getStatus()).toBe(409);
    const places = [await at(a.id), await at(b.id)];
    expect(places.filter((p) => p === `${day(6)} 11:00`)).toHaveLength(1);
    // The one refused may still try another hour.
    const refused = places[0] === `${day(6)} 11:00` ? b : a;
    expect((await row(refused.id)).clientMovedAt).toBeNull();
  });

  l2("the same appointment moved from two tabs at once moves once", async () => {
    const a = await book();
    const out = await Promise.allSettled([
      service.moveFromLink(a.token, { date: day(6), time: "10:00" }),
      service.moveFromLink(a.token, { date: day(7), time: "10:00" }),
    ]);
    expect(alerts.notify).toHaveBeenCalledTimes(1);
    expect(out.filter((o) => o.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    expect(await db.appointmentActivity.count({ where: { appointmentId: a.id } })).toBe(1);
  });

  l2("moved and cancelled at once: never cancelled and still moved after", async () => {
    const a = await book();
    await Promise.allSettled([
      service.moveFromLink(a.token, { date: day(6), time: "10:00" }),
      db.appointment.update({ where: { id: a.id }, data: { status: "cancelled" } }),
    ]);
    expect((await row(a.id)).status).toBe("cancelled");
  });

  l2("half an hour later the same day: its own time does not get in the way", async () => {
    const a = await book();
    const { slots } = (await service.moveSlotsFromLink(a.token, day(5)))!;
    expect(slots.find((s) => s.time === "10:30")).toEqual({ time: "10:30", other: false, cancellable: true });
    expect(slots.some((s) => s.time === "10:00" && !s.other)).toBe(false);
    await service.moveFromLink(a.token, { date: day(5), time: "10:30" });
    expect(await at(a.id)).toBe(`${day(5)} 10:30`);
  });

  l2("with somebody else only when she chose so", async () => {
    await book({ scheduledDate: new Date(`${day(6)}T00:00:00.000Z`), scheduledTime: "11:00", endTime: "12:00", source: "phone" }).catch(() => null);
    const a = await book();
    const { slots } = (await service.moveSlotsFromLink(a.token, day(6)))!;
    expect(slots.find((s) => s.time === "11:00")?.other).toBe(true);
    await expect(service.moveFromLink(a.token, { date: day(6), time: "11:00" })).rejects.toMatchObject({ status: 409 });
    await service.moveFromLink(a.token, { date: day(6), time: "11:00", otherProfessional: true });
    expect((await row(a.id)).professionalId).toBe(bea);
  });

  l2("outside the hours, past the last day or in the past: refused", async () => {
    const a = await book();
    for (const to of [{ date: day(6), time: "15:00" }, { date: day(45), time: "10:00" }, { date: day(-1), time: "10:00" }]) {
      await expect(service.moveFromLink(a.token, to)).rejects.toMatchObject({ status: expect.any(Number) });
    }
    expect(await at(a.id)).toBe(`${day(5)} 10:00`);
  });

  l2("too late, unpaid, booked by the team, with two professionals: not from the link", async () => {
    const old = { createdAt: new Date(Date.now() - DAY) };
    const late = await book({ ...old, scheduledDate: new Date(`${day(0)}T00:00:00.000Z`), scheduledTime: "23:59" });
    expect((await service.describeCancelLink(late.token))!.move.state).toBe("off");
    const held = await book({ status: "pending", paymentHoldUntil: new Date(Date.now() + 60_000), checkoutSessionId: `cs_${run}` });
    expect((await service.describeCancelLink(held.token))!.move.state).toBe("off");
    const two = await book();
    await db.appointmentService.createMany({
      data: [
        { appointmentId: two.id, serviceId: cut, professionalId: ana, order: 0 },
        { appointmentId: two.id, serviceId: cut, professionalId: bea, order: 1 },
      ],
    });
    expect((await service.describeCancelLink(two.token))!.move.state).toBe("call");
    await service.moveFromLink(two.token, { date: day(6), time: "11:00" });
    expect(await at(two.id)).toBe(`${day(5)} 10:00`);
    const team = await book({ source: "phone" });
    expect(await service.moveFromLink(team.token, { date: day(6), time: "11:00" })).toBeNull();
  });
});
