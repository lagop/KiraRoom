import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { addressKey } from "../common/client-ip";
import { OnlineClientInfoDto } from "./dto/book-appointment.dto";
import {
  assertPublicBookingAllowed,
  PublicBookingLimitException,
  publicBookingLimits,
  salonDailyCap,
} from "./public-booking-caps";

/** Security audit 2026-12-26: one computer could fill a salon's diary and email anyone through it. */
describe("caps on public bookings", () => {
  const NOW = new Date("2026-12-26T10:00:00Z");
  const LIMITS = { perAddressSalonDay: 3, perAddressDay: 5, perPersonPending: 2, perPersonDay: 3, perSalonDay: 10, perProfessionalDay: 4 };
  const her = { email: "ana@example.test", phone: "+34600111222" };

  function world(
    opts: { madeToday?: number; pending?: any[]; recent?: any[]; professionals?: number; override?: number | null } = {},
  ) {
    const counts = new Map<string, number>();
    const redis = {
      increment: jest.fn(async (key: string) => {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return counts.get(key)!;
      }),
    };
    const db = {
      appointment: {
        count: jest.fn(async (_args: any) => opts.madeToday ?? 0),
        findMany: jest.fn(async ({ where }: any) =>
          (where.status ? (opts.pending ?? []) : (opts.recent ?? [])).map((client: any) => ({ client })),
        ),
      },
      tenant: {
        findUnique: jest.fn(async (_args: any) => ({
          publicBookingsPerDay: opts.override ?? null,
          _count: { professionals: opts.professionals ?? 1 },
        })),
      },
    };
    const notice = jest.fn();
    const book = (who: any = {}) =>
      assertPublicBookingAllowed(db, redis, { tenantId: "t1", ...who }, { limits: LIMITS, now: NOW, notice });
    return { db, redis, counts, book, notice };
  }

  it("an address: per salon, then across salons; the address itself is not kept", async () => {
    const { book, counts } = world();
    for (let i = 0; i < 3; i++) await book({ ip: "203.0.113.7" });
    await expect(book({ ip: "203.0.113.7" })).rejects.toBeInstanceOf(PublicBookingLimitException);
    await book({ ip: "203.0.113.7", tenantId: "t2" });
    await book({ ip: "203.0.113.7", tenantId: "t2" });
    await expect(book({ ip: "203.0.113.7", tenantId: "t3" })).rejects.toBeInstanceOf(PublicBookingLimitException);
    await book({ ip: "203.0.113.8" });
    expect([...counts.keys()].join()).not.toContain("203.0.113");
    // How many different ones tried in each salon: four tries from one address are one.
    expect(counts.get("pubbook:addresses:2026-12-26:t1")).toBe(2);
    expect(counts.get("pubbook:addresses:2026-12-26:t2")).toBe(1);
  });

  it("an IPv6 customer's whole /64 is one address", async () => {
    const { book } = world();
    for (let i = 1; i <= 3; i++) await book({ ip: `2001:db8:1:2::${i}` });
    await expect(book({ ip: "2001:db8:1:2:aaaa::9" })).rejects.toBeInstanceOf(PublicBookingLimitException);
    await book({ ip: "2001:db8:1:3::1" });
  });

  it("a person: bookings still to come, by email or by phone however it is written", async () => {
    await expect(world({ pending: [her, { email: null, phone: "600 111 222" }] }).book({ phone: "600111222" })).rejects.toBeInstanceOf(
      PublicBookingLimitException,
    );
    await expect(world({ pending: [her, her] }).book({ email: "ANA@example.test" })).rejects.toBeInstanceOf(PublicBookingLimitException);
    // Someone else whose number ends the same is not her.
    await world({ pending: [her, { email: null, phone: "699999922" }] }).book({ phone: "600111222" });
  });

  it("a person: bookings in a day across every salon", async () => {
    const { book, db } = world({ recent: [her, her, her] });
    await expect(book({ email: her.email })).rejects.toBeInstanceOf(PublicBookingLimitException);
    expect(db.appointment.findMany.mock.calls[1][0].where.tenantId).toBeUndefined();
  });

  it("a salon: bookings from outside in 24 hours, not the panel's", async () => {
    const { book, db } = world({ madeToday: 10 });
    await expect(book(her)).rejects.toBeInstanceOf(PublicBookingLimitException);
    expect(db.appointment.count.mock.calls[0][0].where).toMatchObject({ tenantId: "t1", source: { in: ["online", "widget"] } });
  });

  it("a salon's grows with its active professionals, and the console's number wins", async () => {
    await expect(world({ madeToday: 11, professionals: 3 }).book(her)).resolves.toBeUndefined();
    await expect(world({ madeToday: 12, professionals: 3 }).book(her)).rejects.toBeInstanceOf(PublicBookingLimitException);
    await expect(world({ madeToday: 19, professionals: 3, override: 20 }).book(her)).resolves.toBeUndefined();
    await expect(world({ madeToday: 11, professionals: 3, override: 11 }).book(her)).rejects.toBeInstanceOf(PublicBookingLimitException);
    const { db, book } = world();
    await book(her);
    expect(db.tenant.findUnique.mock.calls[0][0].select._count.select.professionals).toEqual({ where: { isActive: true } });
  });

  it("tells at half of it without refusing, and when it refuses", async () => {
    const calls = async (madeToday: number) => {
      const w = world({ madeToday });
      await w.book(her).catch(() => undefined);
      return w.notice.mock.calls.map(([level, cap]) => [level, cap.limit]);
    };
    expect(await calls(4)).toEqual([]);
    expect(await calls(5)).toEqual([["high", 10]]);
    expect(await calls(9)).toEqual([["high", 10]]);
    expect(await calls(10)).toEqual([["reached", 10]]);
  });

  it("answers 429 with a message for the client: hers, or the salon's", async () => {
    const full: any = await world({ madeToday: 10 }).book(her).catch((e) => e);
    expect(full.getStatus()).toBe(429);
    expect(full.getResponse()).toMatchObject({ code: "PUBLIC_BOOKING_LIMIT", message: expect.stringMatching(/^El salón .*Llama al salón/) });
    const hers: any = await world({ pending: [her, her] }).book(her).catch((e) => e);
    expect(hers.getResponse().message).toMatch(/^Has llegado al máximo.*Llama al salón/);
  });

  it("with the real numbers: 150 up to five professionals, then 30 each", () => {
    const real = publicBookingLimits({});
    const cap = (professionals: number, override?: number) => {
      const c = salonDailyCap({ professionals, override }, real);
      return [c.warnAt, c.limit];
    };
    expect([cap(0), cap(1), cap(5), cap(6), cap(10), cap(30)]).toEqual([[75, 150], [75, 150], [75, 150], [90, 180], [150, 300], [450, 900]]);
    expect(cap(10, 501)).toEqual([251, 501]);
  });

  it("limits come from the environment; anything odd falls back", () => {
    expect(publicBookingLimits({ PUBLIC_BOOKINGS_PER_SALON_DAY: "300", PUBLIC_BOOKINGS_PER_PERSON_DAY: "x", PUBLIC_BOOKINGS_PER_ADDRESS_DAY: "" } as any)).toMatchObject({
      perSalonDay: 300,
      perPersonDay: 8,
      perAddressDay: 60,
    });
  });
});

describe("addressKey", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["2001:0db8:0001:0002::1", "2001:db8:1:2::/64"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["", ""],
  ])("%s -> %s", (ip, key) => expect(addressKey(ip)).toBe(key));
});

describe("the name on an online booking", () => {
  const errors = (firstName: string, lastName = "Ruiz") =>
    validateSync(plainToInstance(OnlineClientInfoDto, { firstName, lastName, phone: "600111222" }));

  it.each(["Ana", "M.Carmen", "Mª Ángeles", "Ana-Belén", "J. Luis", "O'Neill", "Mari.Esther"])("%s is a name", (n) =>
    expect(errors(n)).toEqual([]),
  );
  it.each(["https://x.test", "Gana en oferta.com", "www.algo", "premio bit.ly/abc", "Ana\nhttp://x.test"])("%s is not", (n) => {
    expect(errors(n)).toHaveLength(1);
    expect(errors("Ana", n)).toHaveLength(1);
  });
  it("keeps the rules it had: required, and at most 100 characters", () => {
    expect(errors("")).toHaveLength(1);
    expect(errors("a".repeat(101))).toHaveLength(1);
    expect(errors("Ana", "a".repeat(101))).toHaveLength(1);
    expect(errors(undefined as any)).toHaveLength(1);
  });
});
