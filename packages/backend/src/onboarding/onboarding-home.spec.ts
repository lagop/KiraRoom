import { OnboardingService } from "./onboarding.service";
import { OnboardingController } from "./onboarding.controller";
import { PRODUCT_EVENTS } from "../common/telemetry/product-events.service";

/**
 * The home's «Primeros pasos» card (GET /onboarding/home): when the salon
 * signed up, and whether it made the test booking. The booking is deleted
 * the next salon day (D27), so the wizard records an event when it makes it.
 */

function homeService(opts: { createdAt?: Date | null; event?: boolean; testBooking?: boolean }) {
  const prisma: any = {
    tenant: {
      findUnique: jest.fn(async () => (opts.createdAt === null ? null : { createdAt: opts.createdAt ?? new Date("2026-12-01T10:00:00Z") })),
    },
    productEvent: { findFirst: jest.fn(async () => (opts.event ? { id: "e1" } : null)) },
    appointment: { findFirst: jest.fn(async () => (opts.testBooking ? { id: "a1" } : null)) },
  };
  return { prisma, svc: new OnboardingService(prisma, {} as any) };
}

describe("OnboardingService.getHome", () => {
  it("the signup date, and no test booking yet", async () => {
    const { prisma, svc } = homeService({});
    await expect(svc.getHome("t1")).resolves.toEqual({
      signedUpAt: new Date("2026-12-01T10:00:00Z"),
      testBookingMade: false,
    });
    expect(prisma.productEvent.findFirst.mock.calls[0][0].where).toEqual({
      tenantId: "t1",
      name: PRODUCT_EVENTS.TEST_BOOKING_MADE,
    });
    expect(prisma.appointment.findFirst.mock.calls[0][0].where).toEqual({ tenantId: "t1", isTest: true });
  });

  it("a test booking still in the agenda counts", async () => {
    const { svc } = homeService({ testBooking: true });
    await expect(svc.getHome("t1")).resolves.toMatchObject({ testBookingMade: true });
  });

  it("a test booking already deleted counts through its event", async () => {
    const { svc } = homeService({ event: true });
    await expect(svc.getHome("t1")).resolves.toMatchObject({ testBookingMade: true });
  });

  it("is for owner and admins", () => {
    const roles = Reflect.getMetadata("roles", OnboardingController.prototype.getHome);
    expect(roles).toEqual(expect.arrayContaining(["owner", "admin"]));
    expect(roles).not.toContain("staff");
  });
});

describe("the wizard records the test booking once it is made", () => {
  const NOW = new Date("2026-10-01T00:00:00.000Z");
  const FIRST = { clientName: "Lucía Ejemplo", serviceName: "Corte mujer", date: "2026-10-20", time: "10:30" };

  function wizard(professional: any = { id: "p1", firstName: "Carmen", lastName: "Sánchez" }) {
    const prisma: any = {
      tenant: {
        findUnique: jest.fn(async () => ({ id: "t1", currency: "EUR", timezone: "Europe/Madrid" })),
        update: jest.fn(async () => ({})),
      },
      service: {
        findMany: jest.fn(async () => [{ id: "s1", name: "Corte mujer", duration: 45, price: "25.50", isActive: true }]),
        create: jest.fn(async () => ({ id: "s-new" })),
      },
      professional: { findFirst: jest.fn(async () => professional) },
      professionalLocation: { findMany: jest.fn(async () => []) },
      client: { findFirst: jest.fn(async () => null), create: jest.fn(async ({ data }: any) => ({ id: "c1", ...data })) },
      appointment: {
        findMany: jest.fn(async () => []),
        create: jest.fn(async ({ data }: any) => ({ id: "a1", ...data })),
      },
    };
    prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
    const events = { recordOnce: jest.fn(async () => undefined), record: jest.fn() };
    return { prisma, events, svc: new OnboardingService(prisma, {} as any, events as any) };
  }

  it("records test_booking_made when the booking is created", async () => {
    const { events, svc } = wizard();
    const out = await svc.submitWizard("t1", { firstAppointment: FIRST }, NOW);
    expect(out.saved.appointment).toBe(true);
    expect(events.recordOnce).toHaveBeenCalledWith(PRODUCT_EVENTS.TEST_BOOKING_MADE, "t1");
  });

  it("records nothing when no booking was made", async () => {
    const { events, svc } = wizard(null);
    const out = await svc.submitWizard("t1", { firstAppointment: FIRST }, NOW);
    expect(out.saved.appointment).toBe(false);
    expect(events.recordOnce).not.toHaveBeenCalled();
  });
});
