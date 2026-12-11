import { readFileSync } from "fs";
import { join } from "path";
import { AppointmentsService } from "./appointments.service";

/**
 * The team's push notices hang off the places every booking, cancellation
 * and move goes through, with whoever made the change (never told).
 */
describe("team push notices from appointments", () => {
  function service() {
    const s = Object.create(AppointmentsService.prototype) as any;
    s.logger = { log: () => {}, warn: () => {}, error: () => {} };
    s.push = { appointmentEvent: jest.fn(async () => 1) };
    s.sendAppointmentCreatedNotifications = jest.fn(async () => ({ emailSent: false, smsSent: false }));
    s.events = { recordOnce: jest.fn(async () => undefined) };
    return s;
  }
  const appointment = (extra: Record<string, unknown> = {}) => ({
    id: "a1",
    tenantId: "t1",
    clientId: "c1",
    serviceId: "s1",
    status: "confirmed",
    isTest: false,
    client: { isTest: false },
    ...extra,
  });

  it("a booking from the panel: the team hears of it, not whoever booked it", async () => {
    const s = service();
    await s.afterAppointmentCreated(appointment(), undefined, { actorUserId: "u-owner" });
    expect(s.push.appointmentEvent).toHaveBeenCalledWith("booked", "a1", { actorUserId: "u-owner" });
    // The email/SMS path gets the options it always got.
    expect(s.sendAppointmentCreatedNotifications).toHaveBeenCalledWith(expect.anything(), {});
  });

  it("an online booking (the client): nobody of the team is excluded", async () => {
    const s = service();
    await s.afterAppointmentCreated(appointment(), "online", { publicBooking: true });
    expect(s.push.appointmentEvent).toHaveBeenCalledWith("booked", "a1", { actorUserId: null });
    expect(s.sendAppointmentCreatedNotifications).toHaveBeenCalledWith(expect.anything(), { publicBooking: true });
  });

  it("never for a test booking, and nothing without push", async () => {
    const s = service();
    await s.afterAppointmentCreated(appointment({ isTest: true }));
    await s.afterAppointmentCreated(appointment({ client: { isTest: true } }));
    expect(s.push.appointmentEvent).not.toHaveBeenCalled();
    s.push = undefined;
    await expect(s.afterAppointmentCreated(appointment())).resolves.toBeDefined();
  });

  it("a cancellation by the system (the client's link, an expired booking) has no actor", () => {
    const s = service();
    s.pushTeam("cancelled", appointment(), undefined);
    s.pushTeam("cancelled", appointment(), "u-sara");
    expect(s.push.appointmentEvent.mock.calls).toEqual([
      ["cancelled", "a1", { actorUserId: null }],
      ["cancelled", "a1", { actorUserId: "u-sara" }],
    ]);
  });

  it("a push failure never reaches the booking", async () => {
    const s = service();
    s.push.appointmentEvent = jest.fn(() => Promise.reject(new Error("push down")));
    expect(() => s.pushTeam("booked", appointment(), null)).not.toThrow();
    await new Promise((r) => setImmediate(r));
  });

  it("every path that books, cancels or moves goes through a hooked place", () => {
    const src = readFileSync(join(__dirname, "appointments.service.ts"), "utf8");
    // Created: afterAppointmentCreated (panel, online page, widget, receptionist, paid bookings).
    expect(src).toMatch(/afterAppointmentCreated[\s\S]{0,600}this\.pushTeam\("booked"/);
    // Cancelled: afterStatusChange, the one path of every status change.
    expect(src).toMatch(/case AppointmentStatus\.cancelled:[\s\S]{0,900}this\.pushTeam\("cancelled", updated, user\?\.id\)/);
    // Moved: the edit form (update) and the agenda/copilot (applyVisit).
    expect(src.match(/this\.pushTeam\("rescheduled"/g)).toHaveLength(2);
    // The panel's booking names who made it.
    expect(src).toMatch(/afterAppointmentCreated\(appointment, undefined, \{ actorUserId: user\.id \}\)/);
  });
});
