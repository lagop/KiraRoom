import { readFileSync } from "fs";
import { join } from "path";
import { AppointmentsService } from "./appointments.service";

/**
 * `first_booking_received` is the first real appointment created through
 * the app. Never a test booking (D27), never an imported one
 * (saas/activation-funnel.ts explains every "first booking" signal).
 */
describe("first_booking_received", () => {
  function service() {
    const s = Object.create(AppointmentsService.prototype) as any;
    s.logger = { log: () => {}, warn: () => {}, error: () => {} };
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

  it("is recorded for a real appointment, with its source", async () => {
    const s = service();
    await s.afterAppointmentCreated(appointment(), "online", { publicBooking: true });
    expect(s.events.recordOnce).toHaveBeenCalledWith("first_booking_received", "t1", { source: "online" });
  });

  it("panel appointments say dashboard", async () => {
    const s = service();
    await s.afterAppointmentCreated(appointment());
    expect(s.events.recordOnce).toHaveBeenCalledWith("first_booking_received", "t1", { source: "dashboard" });
  });

  it("is never recorded for a test booking or a test client's", async () => {
    const s = service();
    await s.afterAppointmentCreated(appointment({ isTest: true }));
    await s.afterAppointmentCreated(appointment({ client: { isTest: true } }));
    expect(s.events.recordOnce).not.toHaveBeenCalled();
  });

  it("the importer and the wizard's test booking write rows directly and never record it", () => {
    const src = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
    for (const file of ["import/import.service.ts", "onboarding/onboarding.service.ts"]) {
      const code = src(file);
      expect(code).not.toMatch(/FIRST_BOOKING_RECEIVED|first_booking_received/);
      expect(code).not.toMatch(/afterAppointmentCreated|appointmentsService\.create\(/);
    }
  });
});
