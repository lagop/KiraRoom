import { AppointmentsService } from "./appointments.service";
import { professionalChanged, visitTeamText } from "./professional-change";

/**
 * Passing a visit to somebody else told the client nothing. The salon now
 * chooses, with the box ticked; this is what counts as a change, and who is told.
 */
const ana = { firstName: "Ana", lastName: "Ruiz" };
const eva = { firstName: "Eva", lastName: "Sanz" };
const line = (serviceId: string, professionalId: string | null, professional: any = null, name = serviceId) => ({
  serviceId,
  professionalId,
  professional,
  service: { name },
});

describe("whether somebody else does it", () => {
  it("the visit's professional, or one of its services'", () => {
    expect(professionalChanged({ professionalId: "ana" }, { professionalId: "eva" })).toBe(true);
    expect(professionalChanged({ professionalId: "ana" }, { professionalId: "ana" })).toBe(false);
    const before = { professionalId: "ana", services: [line("cut", "ana"), line("colour", "ana")] };
    expect(professionalChanged(before, { professionalId: "ana", services: [line("cut", "ana"), line("colour", "eva")] })).toBe(true);
    // In another order, or with the professional left to the visit's: the same people.
    expect(professionalChanged(before, { professionalId: "ana", services: [line("colour", null), line("cut", "ana")] })).toBe(false);
  });

  it("adding or removing a service is another edit", () => {
    const before = { professionalId: "ana", services: [line("cut", "ana")] };
    expect(professionalChanged(before, { professionalId: "ana", services: [line("cut", "ana"), line("colour", "eva")] })).toBe(false);
  });

  it("who does it, by service when there are several", () => {
    expect(visitTeamText({ professional: ana, services: [line("cut", null, null, "Corte")] })).toBe("Ana Ruiz");
    expect(visitTeamText({ professional: ana, services: [line("cut", "ana", ana, "Corte"), line("colour", "eva", eva, "Color")] })).toBe(
      "Ana Ruiz (Corte), Eva Sanz (Color)",
    );
    expect(visitTeamText({})).toBeNull();
  });
});

describe("telling the client", () => {
  const stored = (over: Record<string, any> = {}) => ({
    id: "a1",
    tenantId: "t1",
    clientId: "c1",
    status: "confirmed",
    scheduledDate: new Date("2099-01-05T00:00:00.000Z"),
    scheduledTime: "10:00",
    professionalId: "eva",
    professional: eva,
    service: { name: "Corte" },
    services: [],
    client: { firstName: "Marta", lastName: "Gil", email: "marta@example.test", phone: "600111222" },
    tenant: { name: "Salón Prueba", timezone: "Europe/Madrid" },
    ...over,
  });
  function salon(row: any, over: { emailFails?: boolean; optedOut?: string[]; sms?: boolean } = {}) {
    const svc: any = Object.create(AppointmentsService.prototype);
    svc.logger = { warn: jest.fn(), error: jest.fn() };
    svc.prisma = { appointment: { findFirst: jest.fn(async () => row) } };
    svc.notificationsService = { shouldSendNotification: jest.fn(async (_c: string, _t: string, ch: string) => !over.optedOut?.includes(ch)) };
    svc.emailService = { sendAppointmentProfessionalChanged: jest.fn(async () => ({ success: !over.emailFails, error: "x" })) };
    svc.smsService = { sendAppointmentProfessionalChanged: jest.fn(async () => ({ success: true })) };
    svc.featureFlags = { isFeatureUnlocked: jest.fn(async () => over.sms ?? true) };
    svc.paidMoneyForEmail = () => ({});
    svc.emailPlace = async () => ({});
    svc.cancelDeadlineForEmail = async () => ({});
    return svc;
  }
  const tell = (svc: any) => svc.tellClientOfNewProfessional("t1", "a1", { professionalId: "ana" });

  it("by email, naming who will see her", async () => {
    const svc = salon(stored());
    expect(await tell(svc)).toEqual({ sent: true, channel: "email" });
    expect(svc.emailService.sendAppointmentProfessionalChanged).toHaveBeenCalledWith(
      expect.objectContaining({ clientEmail: "marta@example.test", professionalName: "Eva Sanz", time: "10:00" }),
    );
    expect(svc.smsService.sendAppointmentProfessionalChanged).not.toHaveBeenCalled();
  });

  it("by SMS when the email did not go; when nothing can, the salon is told so", async () => {
    expect(await tell(salon(stored(), { emailFails: true }))).toEqual({ sent: true, channel: "sms" });
    expect(await tell(salon(stored(), { optedOut: ["email", "sms"] }))).toEqual({ sent: false, channel: null });
  });

  it("nothing for the same professional, a visit that is over or one that has passed", async () => {
    for (const over of [{ professionalId: "ana" }, { status: "completed" }, { scheduledDate: new Date("2020-01-05T00:00:00.000Z") }]) {
      const svc = salon(stored(over));
      expect(await tell(svc)).toBeNull();
      expect(svc.emailService.sendAppointmentProfessionalChanged).not.toHaveBeenCalled();
    }
  });
});
