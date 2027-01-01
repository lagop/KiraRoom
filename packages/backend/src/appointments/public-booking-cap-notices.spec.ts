import { salonDailyCap } from "./public-booking-caps";
import { PublicBookingNoticesService } from "./public-booking-notices.service";

/** The cap used to cut a salon's online bookings with only a log line: nobody could tell it was a good campaign. */
describe("notices about a salon's online bookings of the day", () => {
  const cap = salonDailyCap({ professionals: 10 }, { perSalonDay: 150, perProfessionalDay: 30 });

  function world(opts: { isInternal?: boolean; alertSent?: boolean; redis?: boolean } = {}) {
    const store = new Map<string, { value: string; ttl: number }>();
    const redis = {
      setIfAbsent: jest.fn(async (key: string, value: string, ttl: number) => {
        if (store.has(key)) return false;
        store.set(key, { value, ttl });
        return true;
      }),
      set: jest.fn(async (key: string, value: string, ttl: number) => void store.set(key, { value, ttl })),
      get: jest.fn(async (key: string) => (key.startsWith("pubbook:addresses:") ? "40" : null)),
    };
    const now = Date.now();
    const booking = (clientId: string, over: any = {}) => ({
      clientId,
      status: "confirmed",
      createdAt: new Date(now - 5 * 3_600_000),
      client: { createdAt: new Date(now - 90 * 86_400_000) },
      ...over,
    });
    const prisma = {
      tenant: {
        findUnique: jest.fn(async ({ select }: any) =>
          select.name ? { name: "Salón Aurora", isInternal: !!opts.isInternal } : { publicBookingsPerDay: null, _count: { professionals: 10 } },
        ),
      },
      appointment: {
        findMany: jest.fn(async (_args: any) => [
          booking("ana"),
          booking("ana", { status: "cancelled" }),
          booking("eva", { createdAt: new Date(now - 60_000), client: { createdAt: new Date(now - 60_000) } }),
        ]),
      },
      user: {
        findMany: jest.fn(async () => [
          { id: "u1", email: "salon@example.test", role: "owner" },
          { id: "u2", email: "admin@example.test", role: "admin" },
        ]),
      },
    };
    const notifications = { create: jest.fn(async (_dto: any) => ({})) };
    const email = { sendEmail: jest.fn(async (_opts: any) => ({ success: true })) };
    const ops = { notify: jest.fn(async (..._args: any[]) => opts.alertSent ?? true) };
    const config = { get: (k: string) => (k === "FRONTEND_URL" ? "https://app.example.test" : undefined) };
    const service = new PublicBookingNoticesService(
      prisma as any,
      notifications as any,
      email as any,
      config as any,
      opts.redis === false ? undefined : (redis as any),
      ops as any,
    );
    return { service, store, notifications, email, ops };
  }

  it("half of it: KiraRoom, once a day, with what helps to judge; the salon is not bothered", async () => {
    const w = world();
    await Promise.all([w.service.notify("high", "t1", cap), w.service.notify("high", "t1", cap)]);
    await w.service.notify("high", "t1", cap);
    expect(w.ops.notify).toHaveBeenCalledTimes(1);
    const [kind, title, detail, scope] = w.ops.notify.mock.calls[0];
    expect([kind, title, scope]).toEqual(["online_bookings_high", "Salón Aurora: 3 de 300", "t1:300"]);
    expect(detail).toContain("Todavía no se ha cortado ninguna");
    expect(detail).toContain("Reservas online: 3 (1 en la última hora)");
    expect(detail).toContain("Personas distintas: 2 (nuevas en el salón: 1)");
    expect(detail).toContain("Anuladas: 1");
    expect(detail).toContain("Conexiones distintas que lo han intentado: 40 hoy, 40 ayer");
    expect(detail).toMatch(/\/saas\/tenants\/t1$/);
    expect(w.notifications.create).not.toHaveBeenCalled();
    expect(w.email.sendEmail).not.toHaveBeenCalled();
  });

  it("reached: KiraRoom and the salon, each once", async () => {
    const w = world();
    await w.service.notify("high", "t1", cap);
    await w.service.notify("reached", "t1", cap);
    await w.service.notify("reached", "t1", cap);
    expect(w.ops.notify.mock.calls.map((c) => c[0])).toEqual(["online_bookings_high", "online_bookings_stopped"]);
    expect(w.notifications.create.mock.calls.map(([n]) => n.userId)).toEqual(["u1", "u2"]);
    expect(w.email.sendEmail).toHaveBeenCalledTimes(1);
    const sent = w.email.sendEmail.mock.calls[0][0];
    expect(sent.to).toBe("salon@example.test");
    expect(sent.text).toContain("300 reservas online en 24 horas");
    expect(sent.text).not.toMatch(/\{\w+\}/);
  });

  it("another salon, and the same one with its limit raised, are news", async () => {
    const w = world();
    await w.service.notify("reached", "t1", cap);
    await w.service.notify("reached", "t2", cap);
    await w.service.notify("reached", "t1", { ...cap, limit: 600 });
    expect(w.ops.notify).toHaveBeenCalledTimes(3);
  });

  it("one that did not go out is tried again in a while, not on every booking", async () => {
    const w = world({ alertSent: false });
    await w.service.notify("high", "t1", cap);
    await w.service.notify("high", "t1", cap);
    expect(w.ops.notify).toHaveBeenCalledTimes(1);
    expect(w.store.get("pubbook:notice:kiraroom:high:t1:300")?.ttl).toBe(900);
  });

  it("one of KiraRoom's own salons: only the salon is told", async () => {
    const w = world({ isInternal: true });
    await w.service.notify("reached", "t1", cap);
    expect(w.ops.notify).not.toHaveBeenCalled();
    expect(w.email.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("never throws: a booking does not fail for it", async () => {
    const w = world();
    w.ops.notify.mockRejectedValue(new Error("down"));
    w.notifications.create.mockRejectedValue(new Error("down"));
    w.email.sendEmail.mockRejectedValue(new Error("down"));
    await expect(w.service.notify("reached", "t1", cap)).resolves.toBeUndefined();
    await expect(world({ redis: false }).service.notify("reached", "t1", cap)).resolves.toBeUndefined();
  });
});
