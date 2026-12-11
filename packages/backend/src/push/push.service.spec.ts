import * as webpush from "web-push";
import { PushService } from "./push.service";
import { appointmentPushPayload, salonDayLabel } from "./push-message";
import { isAllowedPushEndpoint } from "./push-endpoint";
import { pushConfigFrom } from "./push-config";
import { pickPushRecipients, PushSubscriptionRow } from "./push-recipients";
import { forgetPushForSession } from "./push-sessions";
import { sessionRevocations } from "../auth/sessions/session-revocations";

/**
 * The team's push notices: who gets them, what the lock screen shows, and
 * when a device is dropped. Fictitious salon (Salón Aurora) and people.
 */

// A throwaway pair made here, so no key is ever written in the repository.
const keys = webpush.generateVAPIDKeys();
const withKeys = (k: string) =>
  ({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey } as Record<string, string>)[k];
const noKeys = () => undefined;

const FUTURE = new Date("2030-01-01T00:00:00.000Z");

type Sub = PushSubscriptionRow & { endpoint: string; p256dh: string; auth: string; failureCount: number };

function sub(id: string, userId: string, extra: Partial<Sub> = {}): Sub {
  return {
    id,
    userId,
    endpoint: `https://fcm.googleapis.com/fcm/send/fake-${id}`,
    p256dh: "fake-p256dh",
    auth: "fake-auth",
    events: ["booked", "cancelled", "rescheduled"],
    salonWide: false,
    showDetails: false,
    sessionId: null,
    tokenVersion: 0,
    failureCount: 0,
    user: { role: "staff", isActive: true, tokenVersion: 0 },
    ...extra,
  };
}

const APPOINTMENT = {
  id: "apt-1",
  tenantId: "t1",
  isTest: false,
  scheduledDate: new Date("2026-12-17T00:00:00.000Z"),
  scheduledTime: "17:00",
  serviceName: "Corte y peinado",
  professionalId: "pro-marta",
  client: { firstName: "Lucía", lastName: "Prueba", isTest: false },
  service: { name: "Corte" },
  professional: { firstName: "Marta", userId: "u-marta" },
  services: [],
  tenant: { timezone: "Europe/Madrid", deletedAt: null, blockedAt: null },
};

function harness(opts: { subs?: Sub[]; appointment?: any; sessions?: any[]; enabled?: boolean; fail?: Record<string, number> } = {}) {
  const subs = opts.subs ?? [];
  const prisma: any = {
    appointment: { findUnique: jest.fn(async () => opts.appointment ?? APPOINTMENT) },
    pushSubscription: {
      findMany: jest.fn(async () => subs),
      findFirst: jest.fn(async () => null),
      deleteMany: jest.fn(async () => ({ count: 1 })),
      updateMany: jest.fn(async () => ({ count: 1 })),
      upsert: jest.fn(async () => ({})),
    },
    authSession: { findMany: jest.fn(async () => opts.sessions ?? []) },
    user: { findFirst: jest.fn(async () => ({ tokenVersion: 3 })), findUnique: jest.fn() },
  };
  const config = { get: opts.enabled === false ? noKeys : withKeys };
  const service = new PushService(prisma, config as any);
  const sent: Array<{ endpoint: string; payload: any; options: any }> = [];
  service.sender = jest.fn(async (subscription, payload, options) => {
    const status = opts.fail?.[subscription.endpoint];
    if (status) throw Object.assign(new Error(`push service said ${status}`), { statusCode: status });
    sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload), options });
    return { statusCode: 201 };
  });
  return { service, prisma, sent };
}

describe("push config", () => {
  it("is off without both VAPID keys, and says so", () => {
    expect(pushConfigFrom(noKeys).enabled).toBe(false);
    expect(pushConfigFrom((k) => (k === "VAPID_PUBLIC_KEY" ? "only-one" : undefined)).enabled).toBe(false);
    const { service } = harness({ enabled: false });
    expect(service.publicConfig()).toEqual({ enabled: false, publicKey: null });
  });

  it("defaults the subject to the public mailbox", () => {
    expect(pushConfigFrom(withKeys).subject).toBe("mailto:info@kiraroom.com");
  });

  it("without keys nothing is read or sent, and nothing throws", async () => {
    const t = harness({ enabled: false, subs: [sub("s1", "u-marta")] });
    expect(await t.service.appointmentEvent("booked", "apt-1")).toBe(0);
    expect(t.prisma.appointment.findUnique).not.toHaveBeenCalled();
    expect(t.service.sender).not.toHaveBeenCalled();
    await expect(
      t.service.subscribe({ id: "u-marta", tenantId: "t1", role: "staff" }, {
        endpoint: "https://fcm.googleapis.com/fcm/send/fake-x",
        keys: { p256dh: "fake", auth: "fake" },
      }, null),
    ).rejects.toThrow(/no están disponibles/);
  });

  it("bad keys switch push off instead of failing every send", () => {
    const service = new PushService({} as any, { get: (k: string) => (k.startsWith("VAPID_") && k !== "VAPID_SUBJECT" ? "not-a-key" : undefined) } as any);
    expect(service.enabled).toBe(false);
  });

  it("with keys, the panel gets the public key only", () => {
    const { service } = harness();
    expect(service.publicConfig()).toEqual({ enabled: true, publicKey: keys.publicKey });
  });
});

describe("who gets a notice", () => {
  const base = { kind: "booked" as const, sessions: new Map(), now: new Date("2026-12-11T10:00:00Z") };

  it("a professional gets her own appointments only; owner/admin the salon's when asked", () => {
    const plan = pickPushRecipients({
      ...base,
      ownUserIds: new Set(["u-marta"]),
      subscriptions: [
        sub("marta", "u-marta"),
        sub("other-pro", "u-sara"),
        sub("other-pro-asks-all", "u-sara", { salonWide: true }), // staff: ignored
        sub("owner-own-only", "u-owner", { user: { role: "owner", isActive: true, tokenVersion: 0 } }),
        sub("owner-all", "u-owner", { salonWide: true, user: { role: "owner", isActive: true, tokenVersion: 0 } }),
        sub("admin-all", "u-admin", { salonWide: true, user: { role: "admin", isActive: true, tokenVersion: 0 } }),
      ],
    });
    expect(plan.send.map((s) => [s.subscription.id, s.scope])).toEqual([
      ["marta", "own"],
      ["owner-all", "salon"],
      ["admin-all", "salon"],
    ]);
    expect(plan.stale).toEqual([]);
  });

  it("an owner who is also a professional gets her own appointments by default", () => {
    const plan = pickPushRecipients({
      ...base,
      ownUserIds: new Set(["u-owner"]),
      subscriptions: [sub("owner", "u-owner", { user: { role: "owner", isActive: true, tokenVersion: 0 } })],
    });
    expect(plan.send.map((s) => s.scope)).toEqual(["own"]);
  });

  it("never the person who made the change", () => {
    const plan = pickPushRecipients({
      ...base,
      ownUserIds: new Set(["u-marta"]),
      actorUserId: "u-marta",
      subscriptions: [
        sub("marta", "u-marta"),
        sub("owner-all", "u-owner", { salonWide: true, user: { role: "owner", isActive: true, tokenVersion: 0 } }),
      ],
    });
    expect(plan.send.map((s) => s.subscription.id)).toEqual(["owner-all"]);
  });

  it("only the events the device asked for", () => {
    const plan = pickPushRecipients({
      ...base,
      kind: "cancelled",
      ownUserIds: new Set(["u-marta"]),
      subscriptions: [sub("bookings-only", "u-marta", { events: ["booked"] }), sub("all", "u-marta")],
    });
    expect(plan.send.map((s) => s.subscription.id)).toEqual(["all"]);
  });

  it("a deactivated person, or one whose sessions all ended, is dropped", () => {
    const plan = pickPushRecipients({
      ...base,
      ownUserIds: new Set(["u-marta", "u-sara", "u-ana"]),
      subscriptions: [
        sub("deactivated", "u-marta", { user: { role: "staff", isActive: false, tokenVersion: 0 } }),
        sub("deleted", "u-sara", { user: null }),
        sub("logged-out-everywhere", "u-ana", { tokenVersion: 1, user: { role: "staff", isActive: true, tokenVersion: 2 } }),
      ],
    });
    expect(plan.send).toEqual([]);
    expect(plan.stale.sort()).toEqual(["deactivated", "deleted", "logged-out-everywhere"]);
  });

  it("a device whose browser session ended or was revoked is dropped (sign-out, remote sign-out)", () => {
    const now = new Date("2026-12-11T10:00:00Z");
    const sessions = new Map([
      ["live", { subjectId: "u-marta", revokedAt: null, expiresAt: FUTURE }],
      ["revoked", { subjectId: "u-marta", revokedAt: now, expiresAt: FUTURE }],
      ["expired", { subjectId: "u-marta", revokedAt: null, expiresAt: new Date("2026-12-01T00:00:00Z") }],
      ["someone-else", { subjectId: "u-sara", revokedAt: null, expiresAt: FUTURE }],
    ]);
    const plan = pickPushRecipients({
      ...base,
      now,
      sessions,
      ownUserIds: new Set(["u-marta"]),
      subscriptions: ["live", "revoked", "expired", "purged", "someone-else"].map((id) => sub(id, "u-marta", { sessionId: id })),
    });
    expect(plan.send.map((s) => s.subscription.id)).toEqual(["live"]);
    expect(plan.stale.sort()).toEqual(["expired", "purged", "revoked", "someone-else"]);
  });
});

describe("what the lock screen shows", () => {
  it("by default: what happened and when, no client and no service", () => {
    const p = appointmentPushPayload({
      kind: "booked",
      scope: "own",
      appointmentId: "apt-1",
      timeZone: "Europe/Madrid",
      scheduledDate: new Date("2026-12-17T00:00:00.000Z"),
      scheduledTime: "17:00",
      showDetails: false,
      clientName: "Lucía Prueba",
      serviceName: "Corte y peinado",
      professionalFirstName: "Marta",
    });
    expect(p.title).toBe("Nueva reserva · jue 17 dic, 17:00");
    expect(JSON.stringify(p)).not.toMatch(/Lucía|Prueba|Corte|Marta/);
    expect(p.url).toBe("/dashboard/appointments/apt-1");
    expect(p.tag).toBe("appointment-apt-1");
  });

  it("the whole salon's notices name the professional by first name", () => {
    const p = appointmentPushPayload({
      kind: "cancelled",
      scope: "salon",
      appointmentId: "apt-1",
      timeZone: "Europe/Madrid",
      scheduledDate: "2026-12-17",
      scheduledTime: "17:00",
      showDetails: false,
      clientName: "Lucía Prueba",
      professionalFirstName: "Marta",
    });
    expect(p.title).toBe("Cita cancelada · jue 17 dic, 17:00");
    expect(p.body).toBe("con Marta");
  });

  it("with «Mostrar el nombre…» on: the client and the service", () => {
    const p = appointmentPushPayload({
      kind: "booked",
      scope: "own",
      appointmentId: "apt-1",
      timeZone: "Europe/Madrid",
      scheduledDate: "2026-12-17",
      scheduledTime: "17:00",
      showDetails: true,
      clientName: "Lucía Prueba",
      serviceName: "Corte y peinado",
    });
    expect(p.body).toBe("Lucía Prueba · Corte y peinado");
  });

  it("a move shows both times, on the salon's clock", () => {
    const p = appointmentPushPayload({
      kind: "rescheduled",
      scope: "own",
      appointmentId: "apt-1",
      timeZone: "Europe/Madrid",
      scheduledDate: "2026-12-18",
      // An ISO instant (older rows) is read on the salon's clock: 09:30Z is 10:30 in Madrid.
      scheduledTime: "2026-12-18T09:30:00.000Z",
      oldDate: new Date("2026-12-17T00:00:00.000Z"),
      oldTime: "17:00",
      showDetails: false,
    });
    expect(p.title).toBe("Cita movida · jue 17 dic, 17:00 → vie 18 dic, 10:30");
  });

  it("days read as the salon's calendar day", () => {
    expect(salonDayLabel("2026-12-21")).toBe("lun 21 dic");
    expect(salonDayLabel(new Date("2026-09-03T00:00:00.000Z"))).toMatch(/^jue 3 sept?$/);
  });
});

describe("sending", () => {
  it("tells the professional of a new booking, privately, with a short timeout", async () => {
    const t = harness({ subs: [sub("marta", "u-marta"), sub("sara", "u-sara")] });
    expect(await t.service.appointmentEvent("booked", "apt-1")).toBe(1);
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0].endpoint).toBe("https://fcm.googleapis.com/fcm/send/fake-marta");
    expect(t.sent[0].payload).toEqual({
      title: "Nueva reserva · jue 17 dic, 17:00",
      body: "Toca para ver la cita.",
      url: "/dashboard/appointments/apt-1",
      tag: "appointment-apt-1",
    });
    expect(t.sent[0].options).toEqual(expect.objectContaining({ timeout: 5000, urgency: "high" }));
    expect(t.prisma.pushSubscription.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "marta" }, data: expect.objectContaining({ failureCount: 0 }) }),
    );
  });

  it("a visit with several professionals is each one's, one notice per device", async () => {
    const t = harness({
      appointment: {
        ...APPOINTMENT,
        services: [
          { status: "confirmed", professional: { userId: "u-marta" } },
          { status: "confirmed", professional: { userId: "u-sara" } },
          { status: "cancelled", professional: { userId: "u-ana" } },
        ],
      },
      subs: [sub("marta", "u-marta"), sub("sara", "u-sara"), sub("ana", "u-ana")],
    });
    expect(await t.service.appointmentEvent("booked", "apt-1")).toBe(2);
    expect(t.sent.map((s) => s.endpoint).sort()).toEqual([
      "https://fcm.googleapis.com/fcm/send/fake-marta",
      "https://fcm.googleapis.com/fcm/send/fake-sara",
    ]);
  });

  it("never for the onboarding's test booking", async () => {
    for (const appointment of [{ ...APPOINTMENT, isTest: true }, { ...APPOINTMENT, client: { ...APPOINTMENT.client, isTest: true } }]) {
      const t = harness({ appointment, subs: [sub("marta", "u-marta")] });
      expect(await t.service.appointmentEvent("booked", "apt-1")).toBe(0);
      expect(t.service.sender).not.toHaveBeenCalled();
    }
  });

  it("not the person who booked it from the panel", async () => {
    const t = harness({ subs: [sub("marta", "u-marta")] });
    expect(await t.service.appointmentEvent("booked", "apt-1", { actorUserId: "u-marta" })).toBe(0);
  });

  it("404/410 from the push service delete the device at once", async () => {
    const t = harness({
      subs: [sub("gone", "u-marta"), sub("expired", "u-marta")],
      fail: {
        "https://fcm.googleapis.com/fcm/send/fake-gone": 410,
        "https://fcm.googleapis.com/fcm/send/fake-expired": 404,
      },
    });
    expect(await t.service.appointmentEvent("cancelled", "apt-1")).toBe(0);
    expect(t.prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { id: "gone" } });
    expect(t.prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { id: "expired" } });
  });

  it("other failures count, and never reach the booking", async () => {
    const t = harness({ subs: [sub("flaky", "u-marta")], fail: { "https://fcm.googleapis.com/fcm/send/fake-flaky": 503 } });
    await expect(t.service.appointmentEvent("booked", "apt-1")).resolves.toBe(0);
    expect(t.prisma.pushSubscription.updateMany).toHaveBeenCalledWith({
      where: { id: "flaky" },
      data: { failureCount: { increment: 1 } },
    });
  });

  it("a database error is logged, not thrown", async () => {
    const t = harness();
    t.prisma.appointment.findUnique.mockRejectedValue(new Error("db down"));
    await expect(t.service.appointmentEvent("booked", "apt-1")).resolves.toBe(0);
  });

  it("drops devices whose sessions ended while it looks for recipients", async () => {
    const t = harness({ subs: [sub("old", "u-marta", { sessionId: "sess-gone" })], sessions: [] });
    expect(await t.service.appointmentEvent("booked", "apt-1")).toBe(0);
    expect(t.prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["old"] } } });
  });
});

describe("devices", () => {
  const marta = { id: "u-marta", tenantId: "t1", role: "staff" };
  const input = {
    endpoint: "https://fcm.googleapis.com/fcm/send/fake-new",
    keys: { p256dh: "fake-p256dh", auth: "fake-auth" },
  };

  it("turning on: all three events, her own appointments, no names; with her session and token version", async () => {
    const t = harness();
    expect(await t.service.subscribe(marta, input, "sess-1")).toEqual({
      events: ["booked", "cancelled", "rescheduled"],
      salonWide: false,
      showDetails: false,
    });
    const args = t.prisma.pushSubscription.upsert.mock.calls[0][0];
    expect(args.where).toEqual({ endpoint: input.endpoint });
    expect(args.create).toEqual(
      expect.objectContaining({ userId: "u-marta", tenantId: "t1", sessionId: "sess-1", tokenVersion: 3 }),
    );
  });

  it("the whole salon only for owner and admins", async () => {
    const t = harness();
    expect((await t.service.subscribe(marta, { ...input, salonWide: true }, "sess-1")).salonWide).toBe(false);
    expect((await t.service.subscribe({ ...marta, role: "admin" }, { ...input, salonWide: true }, "sess-1")).salonWide).toBe(true);
  });

  it("refuses an address that is not a push service's (the server would call it)", async () => {
    const t = harness();
    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/x",
      "https://localhost/push",
      "https://169.254.169.254/latest",
      "https://fcm.googleapis.com.evil.test/x",
      "https://user:pw@fcm.googleapis.com/x",
    ]) {
      expect(isAllowedPushEndpoint(endpoint)).toBe(false);
      await expect(t.service.subscribe(marta, { ...input, endpoint }, "sess-1")).rejects.toThrow();
    }
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/abc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ]) {
      expect(isAllowedPushEndpoint(endpoint)).toBe(true);
    }
  });

  it("needs the browser's session, so signing out of it can stop the notices", async () => {
    const t = harness();
    await expect(t.service.subscribe(marta, input, null)).rejects.toThrow(/sesión/);
    expect(t.prisma.pushSubscription.upsert).not.toHaveBeenCalled();
  });

  it("no events at all is refused (turn it off instead)", async () => {
    const t = harness();
    await expect(t.service.subscribe(marta, { ...input, events: [] }, "sess-1")).rejects.toThrow(/al menos un tipo/);
  });

  it("support sessions cannot take a salon's notices", async () => {
    const t = harness();
    await expect(t.service.subscribe({ ...marta, impersonatedBy: "platform" }, input, "sess-1")).rejects.toThrow();
  });

  it("turning off deletes only her own row for that device", async () => {
    const t = harness();
    await t.service.unsubscribe(marta, input.endpoint);
    expect(t.prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { endpoint: input.endpoint, userId: "u-marta", tenantId: "t1" },
    });
  });
});

describe("sessions ending", () => {
  it("signing out of a browser removes the devices it turned on", async () => {
    const prisma = { pushSubscription: { deleteMany: jest.fn(async () => ({ count: 2 })) } };
    expect(await forgetPushForSession(prisma, "sess-1")).toBe(2);
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { sessionId: "sess-1" } });
    expect(await forgetPushForSession(prisma, null)).toBe(0);
  });

  it("never fails a sign-out", async () => {
    const prisma = { pushSubscription: { deleteMany: jest.fn(async () => Promise.reject(new Error("db down"))) } };
    await expect(forgetPushForSession(prisma, "sess-1")).resolves.toBe(0);
  });

  it("logout everywhere / new password / deactivation: the account's older devices go", async () => {
    const t = harness();
    t.service.onModuleInit();
    try {
      t.prisma.user.findUnique.mockResolvedValueOnce({ isActive: true, tokenVersion: 5 });
      sessionRevocations.revoke({ userId: "u-marta" });
      await new Promise((r) => setImmediate(r));
      expect(t.prisma.pushSubscription.deleteMany).toHaveBeenLastCalledWith({
        where: { userId: "u-marta", tokenVersion: { not: 5 } },
      });

      t.prisma.user.findUnique.mockResolvedValueOnce({ isActive: false, tokenVersion: 6 });
      sessionRevocations.revoke({ userId: "u-marta" });
      await new Promise((r) => setImmediate(r));
      expect(t.prisma.pushSubscription.deleteMany).toHaveBeenLastCalledWith({ where: { userId: "u-marta" } });
    } finally {
      t.service.onModuleDestroy();
    }
  });
});
