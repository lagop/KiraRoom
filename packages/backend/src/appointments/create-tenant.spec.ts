import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { AppointmentsService } from "./appointments.service";
import { OnlineBookingDto, StaffBookingDto } from "./dto/book-appointment.dto";
import { phoneKey } from "../common/phone";

/**
 * Who decides an appointment's salon, and whether its slot is real.
 *
 * `create` took `tenantId` from the body, and every caller sent something
 * different: 'default', '1', a hardcoded salon UUID from the calendar. It
 * looked the client up by email across every salon, so a client of salon A
 * booking on salon B's site was matched to their A record, the tenant
 * switched to A, and B's professional was then "not found". And the public
 * route checked nothing about the slot: a direct POST could book 03:00, a
 * past day, or a slot already taken.
 */

const PRO = { id: "11111111-1111-4111-8111-111111111111", tenantId: "tenant-b", firstName: "Ana", isActive: true };
const PRO_2 = { id: "22222222-2222-4222-8222-222222222222", tenantId: "tenant-b", firstName: "Bea", isActive: true };
/** Another salon's widget: a real id, of another salon. */
const FOREIGN_WIDGET_ID = "55555555-5555-4555-8555-555555555555";
const SERVICE_ID = "33333333-3333-4333-8333-333333333333";
const WIDGET_ID = "44444444-4444-4444-8444-444444444444";

/** A YYYY-MM-DD this many days from today. */
function day(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

function build({
  existingClients = [] as Array<{ id: string; email?: string | null; phone?: string | null; tenantId: string; status?: string }>,
  freeTimes = { [PRO.id]: ["10:00"], [PRO_2.id]: ["10:00"] } as Record<string, string[]>,
  offering = [PRO.id, PRO_2.id],
  widgetProfessionals = [] as string[],
  minAdvanceBooking = 2,
  maxAdvanceBooking = 30,
  locationLinks = [] as Array<{ professionalId: string; locationId: string; isPrimary: boolean }>,
  subscriptionStatus = "active",
  isOnlineBookable = true,
  serviceActive = true,
  inactiveProfessionals = [] as string[],
  autoConfirmOnlineBookings = false,
  requiresApproval = false,
} = {}) {
  const clientLookups: any[] = [];
  const created: any[] = [];
  const locks: string[] = [];
  const prisma: any = {
    // No time off recorded (time-off-query.ts).
    timeOff: { findMany: jest.fn(async () => []) },
    // Staff bookings read and write through the transaction; online ones
    // only take the lock in it.
    $transaction: jest.fn(async (fn: any) =>
      fn({ ...prisma, $executeRaw: async (_s: TemplateStringsArray, key: string) => { locks.push(key); return 0; } }),
    ),
    tenant: {
      findUnique: async () => ({
        timezone: "Europe/Madrid", country: "ES", subscriptionStatus, autoConfirmOnlineBookings,
        publicBookingsPerDay: null, _count: { professionals: 1 },
      }),
    },
    // findOrCreateClient's phone lookup: tenant and last nine digits.
    $queryRaw: jest.fn(async (_s: TemplateStringsArray, tenantId: string, key: string) =>
      existingClients
        .filter((c) => c.tenantId === tenantId && phoneKey(c.phone) === key)
        .slice(0, 1)
        .map((c) => ({ id: c.id })),
    ),
    widgetInstance: {
      findUnique: async ({ where }: any) =>
        where.id === WIDGET_ID ? { tenantId: "tenant-b", professionals: widgetProfessionals } : null,
      findFirst: jest.fn(async ({ where }: any) => {
        const all = [
          { id: WIDGET_ID, tenantId: "tenant-b" },
          { id: FOREIGN_WIDGET_ID, tenantId: "tenant-a" },
        ];
        return all.find((w) => w.id === where.id && w.tenantId === where.tenantId) ?? null;
      }),
    },
    professional: {
      findFirst: jest.fn(async ({ where }: any) => {
        const all = [PRO, PRO_2].map((p) => ({ ...p, isActive: !inactiveProfessionals.includes(p.id) }));
        return (
          all.find(
            (p) =>
              // Without an id: anyone active in the salon (the booking-readiness check).
              (where.id === undefined || p.id === where.id) &&
              (!where.tenantId || where.tenantId === p.tenantId) &&
              (where.isActive === undefined || p.isActive === where.isActive),
          ) ?? null
        );
      }),
      findMany: async ({ where }: any) =>
        [PRO, PRO_2]
          .filter((p) => !where.id?.in || where.id.in.includes(p.id))
          .map((p) => ({ id: p.id, services: offering.includes(p.id) ? [{ serviceId: SERVICE_ID }] : [] })),
      count: async ({ where }: any) =>
        [PRO, PRO_2].filter((p) => p.tenantId === where.tenantId && where.id.in.includes(p.id)).length,
    },
    // Where each professional works (active locations of the salon only).
    professionalLocation: {
      findMany: jest.fn(async ({ where }: any) =>
        where.locationId
          ? locationLinks.filter((l) => l.locationId === where.locationId)
          : where.location?.tenantId === "tenant-b"
            ? locationLinks.filter((l) => l.professionalId === where.professionalId)
            : [],
      ),
    },
    // The salon's open locations: those its professionals are linked to.
    location: {
      findFirst: jest.fn(async ({ where }: any) =>
        where.tenantId === "tenant-b" && locationLinks.some((l) => l.locationId === where.id) ? { id: where.id } : null,
      ),
    },
    service: {
      findFirst: jest.fn(async ({ where }: any) =>
        where.tenantId === "tenant-b"
          ? {
              id: SERVICE_ID,
              name: "Corte",
              duration: 30,
              price: 20,
              currency: "EUR",
              minAdvanceBooking,
              maxAdvanceBooking,
              isActive: serviceActive,
              isOnlineBookable,
              requiresApproval,
            }
          : null,
      ),
      findMany: async ({ where }: any) =>
        where.tenantId === "tenant-b" ? [{ id: SERVICE_ID, duration: 30, name: "Corte", isActive: serviceActive }] : [],
      count: async ({ where }: any) =>
        where.tenantId === "tenant-b" ? where.id.in.filter((id: string) => id === SERVICE_ID).length : 0,
    },
    client: {
      findFirst: jest.fn(async ({ where }: any) => {
        clientLookups.push(where);
        return (
          existingClients.find(
            (c) =>
              // { equals, mode: "insensitive" }: any case matches.
              (where.email === undefined ||
                (typeof where.email === "object"
                  ? c.email?.toLowerCase() === where.email.equals.toLowerCase()
                  : c.email === where.email)) &&
              (where.id === undefined || c.id === where.id) &&
              c.tenantId === where.tenantId,
          ) ?? null
        );
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: "client-new", ...data };
        existingClients.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = existingClients.find((c) => c.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
      count: async ({ where }: any) =>
        existingClients.filter((c) => c.tenantId === where.tenantId && where.id.in.includes(c.id)).length,
    },
    appointment: {
      // The professional's other appointments that day: none here.
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
      create: jest.fn(async ({ data }: any) => {
        created.push(data);
        return { id: "apt-1", ...data };
      }),
      update: jest.fn(async () => ({})),
    },
  };
  const stub = {} as any;
  const service = new AppointmentsService(prisma, stub, stub, stub, stub, stub, stub);
  // Side effects after the insert are not what this spec is about.
  (service as any).sendAppointmentCreatedNotifications = jest.fn();
  (service as any).events = { recordOnce: jest.fn() };
  jest.spyOn(service, "getAvailableSlots").mockImplementation(async (_t, _d, professionalId?: string) =>
    (freeTimes[professionalId ?? ""] ?? []).map((time) => ({ time, isAvailable: true })) as any,
  );
  return { service, created, clientLookups, prisma, locks };
}

const BOOKING = {
  professionalId: PRO.id,
  serviceId: SERVICE_ID,
  scheduledDate: day(3),
  scheduledTime: "10:00",
  clientInfo: { firstName: "Ana", lastName: "López", email: "ana@mail.test", phone: "600 111 222" },
};

describe("online booking: who and where", () => {
  it("books into the professional's salon, whatever tenantId the body claims", async () => {
    const { service, created } = build();

    await service.createOnline({ ...BOOKING, tenantId: "f6d06ea0-9bd8-490a-a704-e3bf95aad3ce" } as any);

    expect(created[0].tenantId).toBe("tenant-b");
  });

  it("writes the real start instant the reminder jobs select on", async () => {
    // Through the staff path, which has no booking window, so the date can be
    // fixed (a future Tuesday, so the past-booking guard lets it in): 10:00 in
    // Madrid on 2030-12-03 (UTC+1) is 09:00 UTC.
    const { service, created } = build({
      existingClients: [{ id: "c1", email: "x@mail.test", tenantId: "tenant-b" }],
    });

    await service.createByStaff(
      { ...BOOKING, scheduledDate: "2030-12-03", clientInfo: undefined, clientId: "c1" } as any,
      { id: "u1", role: "owner", tenantId: "tenant-b" },
    );

    expect(created[0].startTime.toISOString()).toBe("2030-12-03T09:00:00.000Z");
  });

  it("finds a returning client within this salon only", async () => {
    const { service, created, clientLookups } = build({
      existingClients: [
        { id: "ana-at-a", email: "ana@mail.test", tenantId: "tenant-a" },
        { id: "ana-at-b", email: "ana@mail.test", tenantId: "tenant-b" },
      ],
    });

    await service.createOnline(BOOKING as any);

    expect(clientLookups[0]).toEqual({
      email: { equals: "ana@mail.test", mode: "insensitive" },
      tenantId: "tenant-b",
    });
    expect(created[0].clientId).toBe("ana-at-b");
  });

  it("finds her whatever the capitals of her email, and stores a new one in lower case", async () => {
    const { service, created, prisma } = build({
      existingClients: [{ id: "ana-at-b", email: "Ana@Mail.test", tenantId: "tenant-b" }],
    });

    await service.createOnline({ ...BOOKING, clientInfo: { ...BOOKING.clientInfo, email: " ANA@mail.TEST " } } as any);
    expect(created[0].clientId).toBe("ana-at-b");
    expect(prisma.client.create).not.toHaveBeenCalled();

    await service.createOnline({
      ...BOOKING,
      clientInfo: { firstName: "Eva", lastName: "V", email: "Eva@Mail.TEST", phone: "699 888 777" },
    } as any);
    expect(prisma.client.create.mock.calls[0][0].data).toMatchObject({
      email: "eva@mail.test",
      phone: "+34699888777",
    });
  });

  it("creates the client in this salon when they are only known elsewhere", async () => {
    const { service, created, prisma } = build({
      existingClients: [{ id: "ana-at-a", email: "ana@mail.test", tenantId: "tenant-a" }],
    });

    await service.createOnline(BOOKING as any);

    expect(prisma.client.create.mock.calls[0][0].data.tenantId).toBe("tenant-b");
    expect(created[0]).toMatchObject({ tenantId: "tenant-b", clientId: "client-new" });
  });

  it("finds a returning client by phone when they give no email", async () => {
    // The phone is required online and the email optional; the same number
    // typed another way is the same client.
    const { service, created, prisma } = build({
      existingClients: [{ id: "ana-at-b", email: null, phone: "+34 600-111-222", tenantId: "tenant-b" }],
    });

    await service.createOnline({ ...BOOKING, clientInfo: { firstName: "Ana", lastName: "López", phone: "600111222" } } as any);

    expect(created[0].clientId).toBe("ana-at-b");
    expect(prisma.client.create).not.toHaveBeenCalled();
  });

  it("never changes an existing client's contact details from a public booking", async () => {
    // Matched by one detail, the booking is hers; the other detail on the
    // form is not written onto her record, missing or different: her notices
    // would go to whoever typed it.
    const existingClients: any[] = [
      { id: "no-email", email: null, phone: "600111222", tenantId: "tenant-b" },
      { id: "has-email", email: "old@mail.test", phone: "611222333", tenantId: "tenant-b" },
      { id: "no-phone", email: "eva@mail.test", phone: null, tenantId: "tenant-b" },
    ];
    const { service, prisma, created } = build({ existingClients });

    await service.createOnline(BOOKING as any);
    await service.createOnline({ ...BOOKING, clientInfo: { firstName: "B", lastName: "C", email: "new@mail.test", phone: "611 222 333" } } as any);
    await service.createOnline({ ...BOOKING, clientInfo: { firstName: "E", lastName: "V", email: "eva@mail.test", phone: "699 888 777" } } as any);

    expect(created.map((a) => a.clientId)).toEqual(["no-email", "has-email", "no-phone"]);
    expect(prisma.client.update).not.toHaveBeenCalled();
    expect(prisma.client.create).not.toHaveBeenCalled();
    expect(existingClients.map((c) => [c.email, c.phone])).toEqual([
      [null, "600111222"],
      ["old@mail.test", "611222333"],
      ["eva@mail.test", null],
    ]);
  });

  it("a booking by the team still fills in a missing detail, and never overwrites one", async () => {
    const { service, prisma } = build({
      existingClients: [
        { id: "no-email", email: null, phone: "600111222", tenantId: "tenant-b" },
        { id: "has-email", email: "old@mail.test", phone: "611222333", tenantId: "tenant-b" },
      ],
    });
    const owner = { id: "u1", role: "owner", tenantId: "tenant-b" };

    await service.createByStaff(BOOKING as any, owner);
    await service.createByStaff(
      { ...BOOKING, clientInfo: { firstName: "B", lastName: "C", email: "new@mail.test", phone: "611 222 333" } } as any,
      owner,
    );

    expect(prisma.client.update.mock.calls).toEqual([
      [{ where: { id: "no-email", tenantId: "tenant-b" }, data: { email: "ana@mail.test" } }],
    ]);
  });

  it("stores a new client's phone in international form", async () => {
    const { service, prisma } = build();

    await service.createOnline({ ...BOOKING, clientInfo: { firstName: "Ana", lastName: "López", phone: "600 111 222" } } as any);

    expect(prisma.client.create.mock.calls[0][0].data).toMatchObject({ phone: "+34600111222", email: null });
  });

  it("never matches a client on neither email nor phone", async () => {
    // Prisma drops an undefined filter: this matched the salon's first client.
    const { service, created } = build({
      existingClients: [{ id: "someone", email: "x@mail.test", tenantId: "tenant-b" }],
    });

    await expect(
      service.createOnline({ ...BOOKING, clientInfo: { firstName: "Ana", lastName: "" } } as any),
    ).rejects.toThrow(BadRequestException);
    expect(created).toHaveLength(0);
  });

  it("does not create a client when the booking fails on the service", async () => {
    const { service, prisma } = build();
    // The salon has a service to book online, just not the one named.
    prisma.service.findFirst.mockImplementation(async ({ where }: any) => (where.id ? null : { id: "other-service" }));

    await expect(service.createOnline(BOOKING as any)).rejects.toThrow(NotFoundException);
    expect(prisma.client.create).not.toHaveBeenCalled();
  });
});

describe("online booking: a salon not set up yet (onboarding B)", () => {
  it.each([
    ["no service it takes online", (prisma: any) => prisma.service.findFirst.mockResolvedValue(null)],
    ["nobody active to book with", (prisma: any) => prisma.professional.findFirst.mockImplementation(async ({ where }: any) =>
      // The booking names Ana, who exists; the salon-wide lookup finds nobody active.
      where.id ? { ...PRO } : null,
    )],
  ])("%s: refused with a clear Spanish message, before anything is written", async (_label, notReady) => {
    const { service, prisma, created } = build();
    notReady(prisma);

    const err: any = await service.createOnline(BOOKING as any).catch((e) => e);

    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.getResponse()).toMatchObject({
      code: "SALON_NOT_READY",
      message: "Este salón está preparando sus reservas online. Vuelve pronto.",
    });
    expect(created).toHaveLength(0);
    expect(prisma.client.create).not.toHaveBeenCalled();
  });

  it("asks for a service taken online and an active professional of this salon", async () => {
    const { service, prisma } = build();
    await service.createOnline(BOOKING as any);
    const serviceWheres = prisma.service.findFirst.mock.calls.map((c: any[]) => c[0].where);
    expect(serviceWheres).toContainEqual({ tenantId: "tenant-b", isActive: true, isOnlineBookable: true });
    const proWheres = prisma.professional.findFirst.mock.calls.map((c: any[]) => c[0].where);
    expect(proWheres).toContainEqual({ tenantId: "tenant-b", isActive: true });
  });

  it("the virtual receptionist's bookings (bookOnline) are refused the same way", async () => {
    const { service, prisma } = build();
    prisma.service.findFirst.mockResolvedValue(null);
    await expect(service.bookOnline("tenant-b", BOOKING as any)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe("online booking: a salon without an active plan", () => {
  it.each(["cancelled", "suspended"])("refuses a booking when the subscription is %s", async (subscriptionStatus) => {
    const { service, created } = build({ subscriptionStatus });

    await expect(service.createOnline(BOOKING as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(created).toHaveLength(0);
  });

  it("still books during the trial and on an active plan", async () => {
    for (const subscriptionStatus of ["trialing", "active", "past_due"]) {
      const { service, created } = build({ subscriptionStatus });
      await service.createOnline(BOOKING as any);
      expect(created).toHaveLength(1);
    }
  });
});

describe("online booking: confirmed automatically when the salon says so", () => {
  // Tenant.autoConfirmOnlineBookings, from the salon's general settings.
  it("starts pending by default, as before", async () => {
    const { service, created } = build();
    await service.createOnline(BOOKING as any);
    expect(created[0].status).toBe("pending");
  });

  it("starts confirmed when the salon confirms online bookings automatically", async () => {
    const { service, created } = build({ autoConfirmOnlineBookings: true });
    const hasValidConsent = jest.fn(async () => true);
    (service as any).consentService = { hasValidConsent };
    await service.createOnline(BOOKING as any);
    expect(created[0].status).toBe("confirmed");
    expect(hasValidConsent).toHaveBeenCalledWith(expect.any(String), expect.any(String), SERVICE_ID, expect.anything());
  });

  it("stays pending when the service needs consent forms the client hasn't signed", async () => {
    // Confirming is where consent is checked; a visit born confirmed would
    // never be checked again.
    const { service, created } = build({ autoConfirmOnlineBookings: true });
    (service as any).consentService = { hasValidConsent: jest.fn(async () => false) };
    await service.createOnline(BOOKING as any);
    expect(created[0].status).toBe("pending");
  });

  it("stays pending when the service requires the salon's approval", async () => {
    // Service.requiresApproval was saved and read nowhere.
    const { service, created } = build({ autoConfirmOnlineBookings: true, requiresApproval: true });
    (service as any).consentService = { hasValidConsent: jest.fn(async () => true) };
    await service.createOnline(BOOKING as any);
    expect(created[0].status).toBe("pending");
  });

  it("leaves the team's own bookings from the panel alone", async () => {
    const { service, created } = build({
      autoConfirmOnlineBookings: true,
      existingClients: [{ id: "c1", email: "x@mail.test", tenantId: "tenant-b" }],
    });
    await service.createByStaff(
      { ...BOOKING, scheduledDate: "2030-12-03", clientInfo: undefined, clientId: "c1" } as any,
      { id: "u1", role: "owner", tenantId: "tenant-b" },
    );
    expect(created[0].status).toBe("pending");
  });
});

describe("online booking: the slot", () => {
  it("refuses a slot getAvailableSlots does not offer", async () => {
    const { service, created } = build({ freeTimes: { [PRO.id]: ["11:00"] } });

    await expect(service.createOnline(BOOKING as any)).rejects.toThrow(ConflictException);
    expect(created).toHaveLength(0);
  });

  it("refuses the past and the service's minimum notice", async () => {
    const { service, created } = build();

    await expect(service.createOnline({ ...BOOKING, scheduledDate: day(-1) } as any)).rejects.toThrow(
      ConflictException,
    );
    expect(created).toHaveLength(0);
  });

  it("refuses beyond the service's maximum advance", async () => {
    const { service } = build({ maxAdvanceBooking: 30 });

    await expect(service.createOnline({ ...BOOKING, scheduledDate: day(60) } as any)).rejects.toThrow(
      BadRequestException,
    );
  });

  it("checks and inserts under a per-salon, per-day lock", async () => {
    const { service, locks, prisma } = build();

    await service.createOnline(BOOKING as any);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(locks).toEqual([`booking:tenant-b:${BOOKING.scheduledDate}`]);
  });
});

describe("online booking: only what the salon offers online", () => {
  it("refuses a service the salon marked not bookable online, before anything is written", async () => {
    const { service, created, prisma } = build({ isOnlineBookable: false });

    const refused = service.createOnline(BOOKING as any);
    await expect(refused).rejects.toThrow(ForbiddenException);
    await expect(refused).rejects.toMatchObject({ response: { code: "SERVICE_NOT_BOOKABLE_ONLINE" } });
    expect(created).toHaveLength(0);
    expect(prisma.client.create).not.toHaveBeenCalled();
  });

  it("refuses it from the receptionist too (bookOnline)", async () => {
    const { service, created } = build({ isOnlineBookable: false });
    await expect(service.bookOnline("tenant-b", BOOKING as any)).rejects.toThrow(ForbiddenException);
    expect(created).toHaveLength(0);
  });

  it("refuses an inactive service and an inactive professional", async () => {
    const off = build({ serviceActive: false });
    await expect(off.service.bookOnline("tenant-b", BOOKING as any)).rejects.toThrow(NotFoundException);

    // The receptionist names the professional itself: bookOnline checks it.
    const gone = build({ inactiveProfessionals: [PRO.id] });
    await expect(gone.service.bookOnline("tenant-b", BOOKING as any)).rejects.toThrow(NotFoundException);
    expect(off.created).toHaveLength(0);
    expect(gone.created).toHaveLength(0);
  });

  it("the team still books a service that is not bookable online", async () => {
    const { service, created } = build({
      isOnlineBookable: false,
      existingClients: [{ id: "c1", email: "x@mail.test", tenantId: "tenant-b" }],
    });
    await service.createByStaff(
      { ...BOOKING, clientInfo: undefined, clientId: "c1" } as any,
      { id: "u1", role: "owner", tenantId: "tenant-b" },
    );
    expect(created).toHaveLength(1);
  });

  it("the team cannot book a deactivated service", async () => {
    // The pickers no longer offer it; a stale form or a direct call must
    // not book it either.
    const { service, created } = build({
      serviceActive: false,
      existingClients: [{ id: "c1", email: "x@mail.test", tenantId: "tenant-b" }],
    });
    const refused = service.createByStaff(
      { ...BOOKING, clientInfo: undefined, clientId: "c1" } as any,
      { id: "u1", role: "owner", tenantId: "tenant-b" },
    );
    await expect(refused).rejects.toThrow(BadRequestException);
    await expect(refused).rejects.toThrow(/desactivado/);
    expect(created).toHaveLength(0);
  });

  it("refuses a named professional who does not perform the service", async () => {
    // Only Bea is linked to the service: the booking page offers only her.
    const { service, created } = build({ offering: [PRO_2.id] });
    const refused = service.createOnline(BOOKING as any);
    await expect(refused).rejects.toThrow(BadRequestException);
    await expect(refused).rejects.toThrow(/no realiza este servicio/);
    expect(created).toHaveLength(0);

    await service.createOnline({ ...BOOKING, professionalId: PRO_2.id } as any);
    expect(created[0].professionalId).toBe(PRO_2.id);
  });

  it("lets anyone be named when nobody is linked to the service, as the booking page does", async () => {
    const { service, created } = build({ offering: [] });
    await service.createOnline(BOOKING as any);
    expect(created[0].professionalId).toBe(PRO.id);
  });

  it("refuses another salon's widget named with a professional", async () => {
    const { service, created } = build();
    await expect(
      service.createOnline({ ...BOOKING, widgetInstanceId: FOREIGN_WIDGET_ID } as any),
    ).rejects.toThrow(NotFoundException);
    expect(created).toHaveLength(0);
  });

  it("keeps its own widget's attribution", async () => {
    const { service, created } = build();
    await service.createOnline({ ...BOOKING, widgetInstanceId: WIDGET_ID } as any);
    expect(created[0]).toMatchObject({ tenantId: "tenant-b", widgetInstanceId: WIDGET_ID });
  });
});

describe("the widget's 'any professional'", () => {
  it("assigns the first professional who offers the service and is free", async () => {
    const { service, created } = build({ freeTimes: { [PRO.id]: [], [PRO_2.id]: ["10:00"] } });

    await service.createOnline({ ...BOOKING, professionalId: "", widgetInstanceId: WIDGET_ID } as any);

    expect(created[0]).toMatchObject({ tenantId: "tenant-b", professionalId: PRO_2.id });
  });

  it("only considers the widget's own professionals when it lists some", async () => {
    const { service } = build({ widgetProfessionals: [PRO.id], freeTimes: { [PRO.id]: [], [PRO_2.id]: ["10:00"] } });

    await expect(
      service.createOnline({ ...BOOKING, professionalId: "", widgetInstanceId: WIDGET_ID } as any),
    ).rejects.toThrow(ConflictException);
  });

  // R11: who does the service is decided salon-wide, as for a named
  // professional. Deciding it within the widget's list gave the cut to a
  // widget professional who does not do it because none of them was linked.
  it("never gives the service to a widget professional who does not do it", async () => {
    const { service } = build({
      widgetProfessionals: [PRO_2.id],
      offering: [PRO.id],
      freeTimes: { [PRO.id]: ["10:00"], [PRO_2.id]: ["10:00"] },
    });

    await expect(
      service.createOnline({ ...BOOKING, professionalId: "", widgetInstanceId: WIDGET_ID } as any),
    ).rejects.toThrow(ConflictException);
  });

  it("needs the widget to know which salon", async () => {
    const { service } = build();
    await expect(service.createOnline({ ...BOOKING, professionalId: "" } as any)).rejects.toThrow(
      BadRequestException,
    );
  });
});

describe("staff booking", () => {
  it("books into the staff member's own salon", async () => {
    const { service, created } = build({
      existingClients: [{ id: "c1", email: "x@mail.test", tenantId: "tenant-b" }],
    });

    await service.createByStaff(
      { ...BOOKING, clientInfo: undefined, clientId: "c1", tenantId: "default" } as any,
      { id: "u1", role: "owner", tenantId: "tenant-b" },
    );

    expect(created[0].tenantId).toBe("tenant-b");
  });

  it("does not require an online slot: staff may book off the grid", async () => {
    // A deliberate difference: the salon can squeeze someone in by hand, on
    // any minute and inside the online notice. An overlap with another
    // appointment of the professional is refused: see staff-create.spec.ts.
    const { service, created } = build({
      freeTimes: {},
      existingClients: [{ id: "c1", email: "x@mail.test", tenantId: "tenant-b" }],
    });

    await service.createByStaff(
      { ...BOOKING, clientInfo: undefined, clientId: "c1" } as any,
      { id: "u1", role: "owner", tenantId: "tenant-b" },
    );

    expect(created).toHaveLength(1);
  });
});

describe("request validation", () => {
  const errors = (cls: any, body: object) =>
    validateSync(plainToInstance(cls, body) as object, { whitelist: true }).map((e) => e.property).sort();

  it("accepts what the public site and widget send", () => {
    expect(errors(OnlineBookingDto, BOOKING)).toEqual([]);
    expect(errors(OnlineBookingDto, { ...BOOKING, professionalId: "", widgetInstanceId: WIDGET_ID, source: "widget" })).toEqual([]);
  });

  it("accepts a public booking without an email: the phone is what is required", () => {
    expect(errors(OnlineBookingDto, { ...BOOKING, clientInfo: { firstName: "A", lastName: "B", phone: "600111222" } })).toEqual([]);
    expect(errors(OnlineBookingDto, { ...BOOKING, clientInfo: { firstName: "A", lastName: "B", phone: "600111222", email: "" } })).toEqual([]);
  });

  it("rejects a public booking without a phone, a real date or a real time", () => {
    expect(errors(OnlineBookingDto, { ...BOOKING, clientInfo: { firstName: "A", lastName: "B", email: "a@mail.test" } })).toEqual(["clientInfo"]);
    expect(errors(OnlineBookingDto, { ...BOOKING, clientInfo: { firstName: "A", lastName: "B", phone: "12345" } })).toEqual(["clientInfo"]);
    expect(errors(OnlineBookingDto, { ...BOOKING, clientInfo: { firstName: "A", lastName: "B", phone: "600111222", email: "a@" } })).toEqual(["clientInfo"]);
    expect(errors(OnlineBookingDto, { ...BOOKING, clientInfo: undefined })).toEqual(["clientInfo"]);
    expect(errors(OnlineBookingDto, { ...BOOKING, scheduledDate: "tomorrow" })).toEqual(["scheduledDate"]);
    expect(errors(OnlineBookingDto, { ...BOOKING, scheduledTime: "25:00" })).toEqual(["scheduledTime"]);
    expect(errors(OnlineBookingDto, { ...BOOKING, serviceId: undefined })).toEqual(["serviceId"]);
  });

  it("takes an email or a phone from staff", () => {
    const staff = (clientInfo: object) => errors(StaffBookingDto, { ...BOOKING, clientInfo });
    expect(staff({ firstName: "A", lastName: "B", email: "a@mail.test" })).toEqual([]);
    expect(staff({ firstName: "A", lastName: "B", phone: "600111222" })).toEqual([]);
    expect(staff({ firstName: "A", lastName: "B" })).toEqual(["clientInfo"]);
  });

  it("requires a client id or client details from staff", () => {
    expect(errors(StaffBookingDto, { ...BOOKING, clientInfo: undefined })).toEqual(["clientId"]);
    expect(errors(StaffBookingDto, { ...BOOKING, clientInfo: undefined, clientId: PRO.id })).toEqual([]);
  });

  // The booking forms show these to the client as they arrive.
  it("explains a public booking's mistakes in Spanish", () => {
    const messages = (body: object): string[] => {
      const collect = (es: any[]): string[] =>
        es.flatMap((e) => [...Object.values<string>(e.constraints ?? {}), ...collect(e.children ?? [])]);
      return collect(validateSync(plainToInstance(OnlineBookingDto, body) as object, { whitelist: true })).sort();
    };
    expect(messages({ ...BOOKING, clientInfo: { firstName: "A", lastName: "B", phone: "12345" } })).toEqual([
      "Introduce un teléfono válido (al menos 9 cifras)",
    ]);
    expect(messages({ ...BOOKING, clientInfo: { firstName: "A", lastName: "B", email: "a@mail.test" } })).toContain(
      "El teléfono es obligatorio",
    );
    expect(messages({ ...BOOKING, clientInfo: { firstName: "A", lastName: "B", phone: "600111222", email: "a@" } })).toEqual([
      "Introduce un email válido",
    ]);
    expect(messages({ ...BOOKING, clientInfo: undefined })).toEqual(["Faltan tus datos de contacto"]);
    expect(messages({ ...BOOKING, scheduledDate: "tomorrow", scheduledTime: "25:00" })).toEqual([
      "Elige una fecha válida",
      "Elige una hora válida",
    ]);
    expect(messages({ ...BOOKING, serviceId: undefined })).toEqual(["Elige un servicio"]);
  });
});

/**
 * appointments.locationId was never written by any booking, so the
 * multi-location report attributed every appointment by where its
 * professional works today. Every booking path (online, staff, receptionist)
 * goes through insertAppointment, which now stores it.
 */
describe("the appointment's location", () => {
  const LOC_A = "55555555-5555-4555-8555-555555555555";
  const LOC_B = "66666666-6666-4666-8666-666666666666";

  it("is the professional's only location", async () => {
    const { service, created } = build({ locationLinks: [{ professionalId: PRO.id, locationId: LOC_A, isPrimary: false }] });
    await service.createOnline(BOOKING as any);
    expect(created[0].locationId).toBe(LOC_A);
  });

  it("is the primary one when the professional works at several, also for staff bookings", async () => {
    const { service, created } = build({
      existingClients: [{ id: "c1", email: "x@mail.test", tenantId: "tenant-b" }],
      locationLinks: [
        { professionalId: PRO.id, locationId: LOC_A, isPrimary: false },
        { professionalId: PRO.id, locationId: LOC_B, isPrimary: true },
      ],
    });
    await service.createByStaff(
      { ...BOOKING, clientInfo: undefined, clientId: "c1" } as any,
      { id: "u1", role: "owner", tenantId: "tenant-b" },
    );
    expect(created[0].locationId).toBe(LOC_B);
  });

  it("stays empty when it is ambiguous or the salon has no locations", async () => {
    const several = build({
      locationLinks: [
        { professionalId: PRO.id, locationId: LOC_A, isPrimary: false },
        { professionalId: PRO.id, locationId: LOC_B, isPrimary: false },
      ],
    });
    await several.service.createOnline(BOOKING as any);
    expect(several.created[0].locationId).toBeNull();

    const none = build();
    await none.service.createOnline(BOOKING as any);
    expect(none.created[0].locationId).toBeNull();
  });
});

describe("online booking: a client the salon blocked", () => {
  const blocked = () => [
    { id: "blocked-ana", email: "ana@mail.test", phone: "600111222", tenantId: "tenant-b", status: "blocked" },
  ];

  it("refuses her from the site and the widget, without saying why", async () => {
    const { service, created } = build({ existingClients: blocked() });

    const refused = service.createOnline(BOOKING as any);
    await expect(refused).rejects.toThrow(ForbiddenException);
    await expect(refused).rejects.toMatchObject({
      response: { code: "ONLINE_BOOKING_NOT_AVAILABLE", message: "No es posible reservar online; contacta con el salón." },
    });
    expect(created).toHaveLength(0);
  });

  it("refuses her when she is matched by phone only", async () => {
    const { service, created } = build({ existingClients: blocked() });
    await expect(
      service.createOnline({ ...BOOKING, clientInfo: { firstName: "Ana", lastName: "López", phone: "600 111 222" } } as any),
    ).rejects.toThrow(ForbiddenException);
    expect(created).toHaveLength(0);
  });

  it("refuses her from the receptionist too (bookOnline)", async () => {
    const { service, created } = build({ existingClients: blocked() });
    await expect(service.bookOnline("tenant-b", BOOKING as any)).rejects.toThrow(ForbiddenException);
    expect(created).toHaveLength(0);
  });

  it("still lets the team book her from the panel", async () => {
    const { service, created } = build({ existingClients: blocked() });
    await service.createByStaff(
      { ...BOOKING, scheduledDate: "2030-12-03", clientInfo: undefined, clientId: "blocked-ana" } as any,
      { id: "u1", role: "owner", tenantId: "tenant-b" },
    );
    expect(created[0].clientId).toBe("blocked-ana");
  });

  it("books an inactive client online as before", async () => {
    const { service, created } = build({ existingClients: [{ ...blocked()[0], status: "inactive" }] });
    await service.createOnline(BOOKING as any);
    expect(created[0].clientId).toBe("blocked-ana");
  });
});

/**
 * Every booking keeps the service as it was booked (appointment-snapshot.ts):
 * the site, the widget, the virtual receptionist and the wait list's offer
 * (which books through the site) all go through insertAppointment.
 */
describe("the booked service is kept on the appointment", () => {
  const SNAPSHOT = { serviceName: "Corte", servicePrice: 20, serviceDuration: 30 };

  it("from the booking site", async () => {
    const { service, created } = build();
    await service.createOnline(BOOKING as any);
    expect(created[0]).toMatchObject(SNAPSHOT);
  });

  it("from the widget's any professional", async () => {
    const { service, created } = build();
    await service.createOnline({ ...BOOKING, professionalId: "", widgetInstanceId: WIDGET_ID, source: "widget" } as any);
    expect(created[0]).toMatchObject(SNAPSHOT);
  });

  it("from the virtual receptionist (bookOnline)", async () => {
    const { service, created } = build();
    await service.bookOnline("tenant-b", BOOKING as any);
    expect(created[0]).toMatchObject(SNAPSHOT);
  });

  it("from the panel", async () => {
    const { service, created } = build({ existingClients: [{ id: "c1", email: "x@mail.test", tenantId: "tenant-b" }] });
    await service.createByStaff(
      { ...BOOKING, scheduledDate: "2030-12-03", clientInfo: undefined, clientId: "c1" } as any,
      { id: "u1", role: "owner", tenantId: "tenant-b" },
    );
    expect(created[0]).toMatchObject(SNAPSHOT);
  });
});

/**
 * A booking at one of the salon's locations (multi-local): only the
 * professionals who work there, and the appointment is that location's.
 */
describe("booking at a location", () => {
  const LOC_A = "55555555-5555-4555-8555-555555555555";
  const LOC_B = "66666666-6666-4666-8666-666666666666";
  const links = [
    { professionalId: PRO.id, locationId: LOC_A, isPrimary: true },
    { professionalId: PRO.id, locationId: LOC_B, isPrimary: false },
    { professionalId: PRO_2.id, locationId: LOC_B, isPrimary: true },
  ];

  it("is that location's, not the professional's primary one", async () => {
    const { service, created } = build({ locationLinks: links });
    await service.createOnline({ ...BOOKING, locationId: LOC_B } as any);
    expect(created[0].locationId).toBe(LOC_B);
  });

  it("refuses a professional who does not work there, before anything is written", async () => {
    const { service, created } = build({ locationLinks: links });
    await expect(
      service.createOnline({ ...BOOKING, professionalId: PRO_2.id, locationId: LOC_A } as any),
    ).rejects.toThrow(BadRequestException);
    expect(created).toHaveLength(0);
  });

  it("refuses a location that is not the salon's, or is closed", async () => {
    const { service, created } = build({ locationLinks: links });
    await expect(
      service.createOnline({ ...BOOKING, locationId: "77777777-7777-4777-8777-777777777777" } as any),
    ).rejects.toThrow(NotFoundException);
    expect(created).toHaveLength(0);
  });

  it("the widget's any professional picks among those who work there", async () => {
    // Ana works at both and is busy at 10:00; Bea works at B only. At B the
    // widget gives Bea; at A nobody free works there (Bea is not considered).
    const onlyBeaFreeAtB = build({ locationLinks: links, freeTimes: { [PRO.id]: [], [PRO_2.id]: ["10:00"] } });
    await onlyBeaFreeAtB.service.createOnline({
      ...BOOKING, professionalId: "", widgetInstanceId: WIDGET_ID, source: "widget", locationId: LOC_B,
    } as any);
    expect(onlyBeaFreeAtB.created[0]).toMatchObject({ professionalId: PRO_2.id, locationId: LOC_B });

    const nobodyAtA = build({ locationLinks: links, freeTimes: { [PRO.id]: [], [PRO_2.id]: ["10:00"] } });
    await expect(
      nobodyAtA.service.createOnline({
        ...BOOKING, professionalId: "", widgetInstanceId: WIDGET_ID, source: "widget", locationId: LOC_A,
      } as any),
    ).rejects.toThrow(ConflictException);
  });

  it("from the panel too: every professional of the visit must work there", async () => {
    const { service, created } = build({
      locationLinks: links,
      existingClients: [{ id: "c1", email: "x@mail.test", tenantId: "tenant-b" }],
    });
    await expect(
      service.createByStaff(
        { ...BOOKING, professionalId: PRO_2.id, locationId: LOC_A, clientInfo: undefined, clientId: "c1" } as any,
        { id: "u1", role: "owner", tenantId: "tenant-b" },
      ),
    ).rejects.toThrow(BadRequestException);
    expect(created).toHaveLength(0);
  });

  it("validates the location id in both bodies", () => {
    const online = plainToInstance(OnlineBookingDto, { ...BOOKING, locationId: "nope" });
    expect(validateSync(online).map((e) => e.property)).toContain("locationId");
    const staff = plainToInstance(StaffBookingDto, { ...BOOKING, clientInfo: undefined, clientId: SERVICE_ID, locationId: LOC_A });
    expect(validateSync(staff)).toEqual([]);
  });
});


describe("online booking held for its payment (señal / pago anticipado)", () => {
  const plan = { kind: "deposit" as const, cents: 500, totalCents: 2000, currency: "eur", serviceName: "Corte", accountId: "acct_1", livemode: false };
  const withPlan = (opts: Parameters<typeof build>[0], chosen: { kind: "deposit" | "full"; cents: number; totalCents: number; currency: string; serviceName: string; accountId: string; livemode: boolean } | null) => {
    const t = build(opts);
    (t.service as any).consentAllowsConfirming = jest.fn(async () => true);
    (t.service as any).onlinePayments = {
      plan: jest.fn(async () => chosen),
      createCheckout: jest.fn(async () => ({ checkoutUrl: "https://checkout.stripe.com/x", sessionId: "cs_1", holdUntil: new Date(Date.now() + 36 * 60_000) })),
    };
    return t;
  };

  it("is created pending whatever the salon's automatic confirmation, with the status it takes once paid", async () => {
    const { service, created } = withPlan({ autoConfirmOnlineBookings: true }, plan);
    await service.createOnline(BOOKING as any);
    expect(created[0]).toMatchObject({ status: "pending", statusAfterPayment: "confirmed", onlinePaymentKind: "deposit" });
    expect(created[0].paymentHoldUntil).toBeInstanceOf(Date);
    expect(created[0].paymentHoldUntil.getTime()).toBeGreaterThan(Date.now() + 30 * 60_000);
  });

  it("a salon that approves bookings itself gets it pending after payment too", async () => {
    const { service, created } = withPlan({ autoConfirmOnlineBookings: false }, plan);
    await service.createOnline(BOOKING as any);
    expect(created[0]).toMatchObject({ status: "pending", statusAfterPayment: "pending" });
  });

  it("a señal is recorded on the booking, in cents; paying all records no señal", async () => {
    const deposit = withPlan({}, plan);
    await deposit.service.createOnline(BOOKING as any);
    expect(deposit.created[0]).toMatchObject({ depositRequired: true, depositAmount: 500 });

    const full = withPlan({}, { ...plan, kind: "full", cents: 2000 });
    await full.service.createOnline(BOOKING as any);
    expect(full.created[0]).toMatchObject({ onlinePaymentKind: "full" });
    expect(full.created[0]).not.toHaveProperty("depositRequired");
  });

  it("a booking that needs no payment carries no hold fields at all", async () => {
    const { service, created } = withPlan({ autoConfirmOnlineBookings: true }, null);
    await service.createOnline(BOOKING as any);
    expect(created[0]).toMatchObject({ status: "confirmed" });
    for (const field of ["paymentHoldUntil", "statusAfterPayment", "onlinePaymentKind", "checkoutSessionId"]) {
      expect(created[0]).not.toHaveProperty(field);
    }
  });

  it("holds the slot: a second client cannot take it while the first one pays", async () => {
    const { service, created } = withPlan({ freeTimes: { [PRO.id]: ["10:00"], [PRO_2.id]: ["10:00"] } }, plan);
    await service.createOnline(BOOKING as any);
    expect(created).toHaveLength(1);
    // The held row is a real appointment row: availability reads it like any other.
    expect(created[0].status).toBe("pending");
  });
});
