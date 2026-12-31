import "reflect-metadata";
import { SumsCheckService, sumsEmail } from "./sums-check.service";
import { SUMS_CHECKS } from "./sums-check";
import { BookingProbeService, PROBE_CLIENT_EMAIL, probeSalon } from "./booking-probe.service";
import { MonitoringService } from "./monitoring.service";
import { MonitoringController } from "./monitoring.controller";
import { SaasOwnerGuard } from "../saas/guards/saas-owner.guard";
import { WatchLogService } from "./watch-log.service";
import { isPlaceholderEmail } from "../common/placeholder-email";
import { setOpsAlertSink } from "../common/ops-alerts/ops-alert-sink";

function memoryRedis() {
  const store = new Map<string, string>();
  return {
    store,
    setIfAbsent: jest.fn(async (k: string, v: string) => (store.has(k) ? false : !!store.set(k, v))),
    set: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    del: jest.fn(async (k: string) => void store.delete(k)),
  };
}
const NOW = new Date("2027-02-03T02:45:00Z");

describe("the nightly check of sums", () => {
  function setup(answers: Record<string, unknown>, sent = true) {
    const redis = memoryRedis();
    const alerts = { notify: jest.fn(async (..._: string[]) => sent) };
    let n = 0;
    const prisma = {
      $queryRaw: jest.fn(async () => {
        const answer = answers[SUMS_CHECKS[n++ % SUMS_CHECKS.length].key] ?? [];
        if (answer instanceof Error) throw answer;
        return answer;
      }),
    };
    const log = new WatchLogService(redis as any);
    return { alerts, log, svc: new SumsCheckService(prisma as any, alerts as any, log, redis as any) };
  }
  const row = { id: "sale-1", tenantId: "t1", detail: "venta 3100, líneas 3000" };

  it("says nothing when all adds up, and leaves word that it looked", async () => {
    const { svc, alerts, log } = setup({});
    expect(await svc.run(NOW)).toEqual([]);
    expect(alerts.notify).not.toHaveBeenCalled();
    expect(await log.last("sums_check")).toEqual({ at: NOW.toISOString(), ok: true });
  });

  it("tells each difference once", async () => {
    const { svc, alerts, log } = setup({ sale_lines: [row] });
    await svc.run(NOW);
    expect(alerts.notify).toHaveBeenCalledTimes(1);
    expect(alerts.notify.mock.calls[0][0]).toBe("sums_mismatch");
    expect(alerts.notify.mock.calls[0][2]).toContain("salón t1, registro sale-1: venta 3100, líneas 3000");
    expect((await log.last("sums_check"))?.ok).toBe(false);
    await svc.run(NOW);
    expect(alerts.notify).toHaveBeenCalledTimes(1);
  });

  it("tells it the next night when the email could not go out", async () => {
    const { svc, alerts } = setup({ sale_lines: [row] }, false);
    await svc.run(NOW);
    await svc.run(NOW);
    expect(alerts.notify).toHaveBeenCalledTimes(2);
  });

  it("one check that cannot run does not stop the others, and is told", async () => {
    const sink = jest.fn(async () => undefined);
    setOpsAlertSink(sink as any);
    const { svc, alerts, log } = setup({ sale_lines: new Error("no such column"), wallet_balance: [row] });
    expect((await svc.run(NOW)).map((f) => f.check)).toEqual(["wallet_balance"]);
    setOpsAlertSink(null);
    expect(alerts.notify).toHaveBeenCalledTimes(1);
    expect(sink).toHaveBeenCalledWith("job_partial", expect.stringContaining("SumsCheckService"), expect.stringContaining("sale_lines"), expect.any(String));
    expect((await log.last("sums_check"))?.detail).toContain("1 sin poder comprobar");
  });

  it("the email lists a few and counts the rest", () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({ ...row, id: `s${i}` }));
    expect(sumsEmail([{ check: "sale_lines", title: "Ventas", rows }])).toContain("- y 3 más");
  });
});

describe("the automatic test booking", () => {
  const env = { ...process.env };
  const realFetch = global.fetch;
  beforeEach(() => {
    process.env.JWT_SECRET = "test-secret";
    global.fetch = jest.fn(async () => new Response("ok")) as any;
  });
  afterEach(() => {
    process.env = { ...env };
    global.fetch = realFetch;
  });

  const BOOKED = "3f0c9a52-1111-4222-8333-444455556666";
  function setup(over: { plan?: unknown; slots?: unknown[]; client?: unknown; state?: string; mine?: number } = {}) {
    const tx: any = {};
    const table = () => ({ updateMany: jest.fn(), delete: jest.fn(), count: jest.fn(async () => over.mine ?? 1) });
    const prisma: any = {
      tenant: { findFirst: jest.fn(async () => ({ id: "t1", slug: "prueba" })) },
      service: { findFirst: jest.fn(async () => ({ id: "s1" })) },
      client: {
        findFirst: jest.fn(async () => (over.client === undefined ? { id: "c1", isTest: true } : over.client)),
        create: jest.fn(async () => ({ id: "c1" })),
        update: jest.fn(),
      },
      appointment: table(),
      consent: table(),
      review: table(),
      promotionUsage: table(),
      loyaltyRedemption: table(),
      inventoryTransaction: table(),
      rebookingReminder: table(),
      $transaction: jest.fn(async () => tx),
    };
    const appointments = {
      getAvailableSlots: jest.fn(async () => over.slots ?? [{ time: "10:00" }, { time: "18:00" }]),
      bookOnline: jest.fn(async (..._: any[]) => ({ id: BOOKED })),
      cancelFromLink: jest.fn(async () => ({ state: over.state ?? "cancelled" })),
    };
    const alerts = { notify: jest.fn(async (..._: string[]) => true) };
    const redis = memoryRedis();
    const log = new WatchLogService(redis as any);
    const payments = { plan: jest.fn(async () => over.plan ?? null) };
    const svc = new BookingProbeService(prisma, appointments as any, payments as any, alerts as any, log, redis as any);
    return { svc, prisma, appointments, alerts, log };
  }

  it("is off unless a salon is named", async () => {
    expect(probeSalon({})).toBeNull();
    expect(probeSalon({ BOOKING_PROBE_SALON: " Prueba " })).toBe("prueba");
    delete process.env.BOOKING_PROBE_SALON;
    const { svc, prisma } = setup();
    await svc.everyThreeHours();
    expect(prisma.tenant.findFirst).not.toHaveBeenCalled();
  });

  it("books the last free time as the test client, cancels it with her link and deletes it", async () => {
    const { svc, prisma, appointments, alerts, log } = setup({ client: null });
    expect(await svc.check("prueba", 0)).toBe(true);
    expect(isPlaceholderEmail(PROBE_CLIENT_EMAIL)).toBe(true);
    expect(prisma.client.create.mock.calls[0][0].data).toMatchObject({ tenantId: "t1", email: PROBE_CLIENT_EMAIL, isTest: true });
    expect(appointments.bookOnline.mock.calls[0][1]).toMatchObject({ scheduledTime: "18:00", source: "online" });
    expect(appointments.cancelFromLink).toHaveBeenCalledTimes(1);
    expect(prisma.appointment.delete).toHaveBeenCalledWith({ where: { id: BOOKED } });
    expect(alerts.notify).not.toHaveBeenCalled();
    expect((await log.last("booking_probe"))?.ok).toBe(true);
  });

  it("marks its client as a test before booking, so nothing is ever sent", async () => {
    const { svc, prisma, appointments } = setup({ client: { id: "c1", isTest: false } });
    await svc.check("prueba", 0);
    expect(prisma.client.update.mock.calls[0][0].data).toEqual({ isTest: true });
    expect(prisma.client.update.mock.invocationCallOrder[0]).toBeLessThan(appointments.bookOnline.mock.invocationCallOrder[0]);
  });

  it("after two failures in a row says where it stopped", async () => {
    const { svc, appointments, alerts, log } = setup();
    appointments.bookOnline.mockRejectedValue(new Error("relation does not exist"));
    expect(await svc.check("prueba", 0)).toBe(false);
    expect(appointments.bookOnline).toHaveBeenCalledTimes(2);
    expect(alerts.notify).toHaveBeenCalledTimes(1);
    expect(alerts.notify.mock.calls[0][2]).toContain("Reservar: relation does not exist");
    expect((await log.last("booking_probe"))?.ok).toBe(false);
  });

  it("one failure that goes away is not an alert", async () => {
    const { svc, appointments, alerts } = setup();
    appointments.bookOnline.mockRejectedValueOnce(new Error("starting up"));
    expect(await svc.check("prueba", 0)).toBe(true);
    expect(alerts.notify).not.toHaveBeenCalled();
  });

  it.each([
    ["the page does not open", {}, "Abrir la página", true],
    ["no free times", { slots: [] }, "Buscar hora libre", false],
    ["the cancel link does not cancel", { state: "too_late" }, "Anular con el enlace", false],
    ["the salon asks for a payment", { plan: { kind: "deposit" } }, "pide pagar", false],
  ])("tells: %s", async (_what, over, text, pageDown) => {
    if (pageDown) global.fetch = jest.fn(async () => new Response("no", { status: 502 })) as any;
    const { svc, appointments, prisma, alerts } = setup(over as any);
    await svc.check("prueba", 0);
    expect(alerts.notify.mock.calls[0][2]).toContain(text);
    // Whatever happened after booking, the booking does not stay.
    if (appointments.bookOnline.mock.calls.length) expect(prisma.appointment.delete).toHaveBeenCalled();
  });

  it("never deletes an appointment that is not its client's", async () => {
    const { svc, prisma } = setup({ mine: 0 });
    await svc.check("prueba", 0);
    expect(prisma.appointment.delete).not.toHaveBeenCalled();
  });
});

describe("the console's test of the alerts", () => {
  it("is the platform owner's only", () => {
    expect(Reflect.getMetadata("__guards__", MonitoringController)).toContain(SaasOwnerGuard);
  });

  it("sends an email each time and says what is not set up", async () => {
    const saved = { s: process.env.SENTRY_DSN, g: process.env.GLITCHTIP_DSN };
    delete process.env.SENTRY_DSN;
    delete process.env.GLITCHTIP_DSN;
    const alerts = { notify: jest.fn(async (..._: string[]) => true) };
    const svc = new MonitoringService(alerts as any, new WatchLogService());
    expect(await svc.test(NOW)).toMatchObject({ emailSent: true, errorSent: null });
    await svc.test(new Date(NOW.getTime() + 1000));
    const scopes = alerts.notify.mock.calls.map((c) => c[3]);
    expect(new Set(scopes).size).toBe(2);
    expect(await svc.status()).toMatchObject({ errorTracker: false, sumsCheck: { last: null } });
    if (saved.s) process.env.SENTRY_DSN = saved.s;
    if (saved.g) process.env.GLITCHTIP_DSN = saved.g;
  });
});
