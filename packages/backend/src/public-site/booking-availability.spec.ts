import { ForbiddenException } from "@nestjs/common";
import {
  SALON_NOT_READY_MESSAGE,
  assertSalonBookingReady,
  bookingUnavailableReason,
  isBookingReady,
  salonBookingReady,
} from "./booking-availability";
import { AppointmentsController } from "../appointments/appointments.controller";

/**
 * A new salon's page is live from signup, before the setup wizard creates a
 * service and a professional. "bookingReady" says when it can take bookings
 * online; until then the page, the widget and the receptionist say so
 * instead of offering an empty form (onboarding B).
 */
describe("bookingReady", () => {
  it("needs a service taken online AND an active professional", () => {
    expect(isBookingReady({ onlineServices: 1, activeProfessionals: 1 })).toBe(true);
    expect(isBookingReady({ onlineServices: 3, activeProfessionals: 2 })).toBe(true);
    expect(isBookingReady({ onlineServices: 0, activeProfessionals: 1 })).toBe(false);
    expect(isBookingReady({ onlineServices: 1, activeProfessionals: 0 })).toBe(false);
    expect(isBookingReady({ onlineServices: 0, activeProfessionals: 0 })).toBe(false);
  });

  function db(service: unknown, professional: unknown) {
    return {
      service: { findFirst: jest.fn(async () => service) },
      professional: { findFirst: jest.fn(async () => professional) },
    };
  }

  it("reads one active, online-bookable service and one active professional of the salon", async () => {
    const d = db({ id: "s1" }, { id: "p1" });
    expect(await salonBookingReady(d, "t1")).toBe(true);
    expect((d.service.findFirst.mock.calls[0] as any[])[0].where).toEqual({ tenantId: "t1", isActive: true, isOnlineBookable: true });
    expect((d.professional.findFirst.mock.calls[0] as any[])[0].where).toEqual({ tenantId: "t1", isActive: true });
  });

  it("is not ready with either one missing (a salon just signed up has neither)", async () => {
    expect(await salonBookingReady(db(null, { id: "p1" }), "t1")).toBe(false);
    expect(await salonBookingReady(db({ id: "s1" }, null), "t1")).toBe(false);
    expect(await salonBookingReady(db(null, null), "t1")).toBe(false);
  });

  it("refuses with SALON_NOT_READY and a Spanish message", async () => {
    const err: any = await assertSalonBookingReady(db(null, null), "t1").catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.getResponse()).toEqual({ code: "SALON_NOT_READY", message: SALON_NOT_READY_MESSAGE });
    expect(SALON_NOT_READY_MESSAGE).toBe("Este salón está preparando sus reservas online. Vuelve pronto.");
    await expect(assertSalonBookingReady(db({ id: "s1" }, { id: "p1" }), "t1")).resolves.toBeUndefined();
  });
});

describe("bookingUnavailableReason", () => {
  it("read-only first, then not ready, else null", () => {
    expect(bookingUnavailableReason("active", true)).toBeNull();
    expect(bookingUnavailableReason("trialing", true)).toBeNull();
    expect(bookingUnavailableReason("trialing", false)).toBe("not_ready");
    expect(bookingUnavailableReason("cancelled", false)).toBe("read_only");
    expect(bookingUnavailableReason("suspended", true)).toBe("read_only");
  });
});

describe("GET /appointments/available-slots before the salon is ready", () => {
  const TENANT = "11111111-1111-4111-8111-111111111111";
  function controller(staff: boolean, ready: boolean) {
    const appointments = {
      assertOnlineBookingReady: jest.fn(async () => {
        if (!ready) throw new ForbiddenException({ code: "SALON_NOT_READY", message: SALON_NOT_READY_MESSAGE });
      }),
      getAvailableSlots: jest.fn(async () => [{ time: "10:00", isAvailable: true }]),
    };
    const viewer = { resolve: jest.fn(async () => ({ staff })) };
    return { c: new AppointmentsController(appointments as any, viewer as any, {} as any), appointments };
  }
  const query = { tenantId: TENANT, date: "2026-12-10" } as any;

  it("refuses the page and the widget, without looking for slots", async () => {
    const { c, appointments } = controller(false, false);
    await expect(c.getAvailableSlots({}, query)).rejects.toBeInstanceOf(ForbiddenException);
    expect(appointments.assertOnlineBookingReady).toHaveBeenCalledWith(TENANT);
    expect(appointments.getAvailableSlots).not.toHaveBeenCalled();
  });

  it("answers as before once it is ready, and for the salon's own team", async () => {
    expect(await controller(false, true).c.getAvailableSlots({}, query)).toHaveLength(1);
    const team = controller(true, false);
    expect(await team.c.getAvailableSlots({}, query)).toHaveLength(1);
    expect(team.appointments.assertOnlineBookingReady).not.toHaveBeenCalled();
  });
});
