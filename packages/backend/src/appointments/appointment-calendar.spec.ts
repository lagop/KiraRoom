import { EmailService } from "../notifications/services/email.service";
import { calendarFile, calendarLinks } from "./appointment-calendar";
import { AppointmentsService } from "./appointments.service";
import { appointmentCancelToken } from "./public-cancel-link";

/** "Añadir a mi calendario": the right hour whatever the server's zone, and only for a confirmed visit. */
const visit = {
  id: "11111111-1111-4111-8111-111111111111",
  createdAt: "2027-01-01T10:00:00Z",
  updatedAt: "2027-01-01T10:00:30Z",
  scheduledDate: new Date("2027-01-08T00:00:00.000Z"),
  scheduledTime: "12:00",
  duration: 45,
  service: { name: "Corte & peinado" },
  tenant: { name: "Peluquería Drago", timezone: "Atlantic/Canary" },
};
const place = { address: "Calle Mayor 1, 35001 Las Palmas", phone: "928 000 000" };
const env = { JWT_SECRET: "secret-for-this-test", API_BASE_URL: "https://api.example.test/" } as any;

describe("the client's calendar links", () => {
  it("open Google's form filled in, at the salon's hour", () => {
    const url = new URL(calendarLinks(visit, place, env).google);
    expect(url.origin).toBe("https://calendar.google.com");
    expect(url.searchParams.get("text")).toBe("Corte & peinado en Peluquería Drago");
    // 12:00 in the Canaries in January is 12:00Z.
    expect(url.searchParams.get("dates")).toBe("20270108T120000Z/20270108T124500Z");
    expect(url.searchParams.get("location")).toBe("Peluquería Drago, Calle Mayor 1, 35001 Las Palmas");
  });
  it("point at the file on the API, or leave it out without its public address", () => {
    expect(calendarLinks(visit, place, env).file).toMatch(
      /^https:\/\/api\.example\.test\/api\/v1\/public\/appointments\/[\w-]+\.[\w-]+\/cita\.ics$/,
    );
    expect(calendarLinks(visit, place, { JWT_SECRET: "x" } as any).file).toBeNull();
  });
  it("the file has the hour, an id of its own and a sequence that grows", () => {
    const file = calendarFile(visit, place);
    expect(file).toContain("DTSTART:20270108T120000Z");
    expect(file).toContain("DTEND:20270108T124500Z");
    expect(file).toMatch(/\r\nUID:11111111-1111-4111-8111-111111111111@kiraroom\.net\r\nSEQUENCE:30\r\n/);
    expect(calendarFile({ ...visit, updatedAt: "2027-01-02T10:00:00Z" }, place)).toContain("SEQUENCE:86400\r\n");
  });
});

describe("where they are offered", () => {
  const stub = {} as any;
  const service: any = new AppointmentsService({} as any, stub, stub, stub, stub, stub, stub);
  service.emailPlace = async () => ({ salonAddress: place.address, salonPhone: place.phone });

  it("for a confirmed visit, not for a request the salon has not answered", async () => {
    expect((await service.calendarFor({ ...visit, status: "confirmed" }))?.google).toContain("calendar.google.com");
    expect(await service.calendarFor({ ...visit, status: "pending" })).toBeNull();
  });
  it("the file of a cancelled visit is not given; the team's own bookings have theirs", async () => {
    service.appointmentForCancelLink = jest.fn(async () => ({ ...visit, status: "cancelled" }));
    expect(await service.calendarFileFromLink("t")).toBeNull();
    service.appointmentForCancelLink = jest.fn(async () => ({ ...visit, status: "confirmed", source: "staff" }));
    expect(await service.calendarFileFromLink("t")).toContain("BEGIN:VEVENT");
    expect(service.appointmentForCancelLink).toHaveBeenCalledWith("t", { anySource: true });
  });

  it("the file opened from the link has the salon's address", async () => {
    const row: any = {
      ...visit, tenantId: "t1", status: "confirmed", source: "online",
      tenant: { ...visit.tenant, street: "Calle Mayor 1", city: "Las Palmas", postalCode: "35001", phone: "928 000 000", email: "a@b.test" },
    };
    const only = (o: any, select: any) => Object.fromEntries(Object.keys(select).filter((k) => k in o).map((k) => [k, o[k]]));
    const prisma = {
      appointment: { findUnique: async ({ include }: any) => ({ ...row, tenant: only(row.tenant, include.tenant.select) }) },
      tenant: { findUnique: async ({ select }: any) => only(row.tenant, select) },
      location: { findMany: async () => [], findFirst: async () => null, findUnique: async () => null },
    };
    const before = process.env.JWT_SECRET;
    process.env.JWT_SECRET = env.JWT_SECRET;
    try {
      const real: any = new AppointmentsService(prisma as any, stub, stub, stub, stub, stub, stub);
      const file = await real.calendarFileFromLink(appointmentCancelToken(visit.id, env.JWT_SECRET));
      expect(file!.replace(/\r\n[ \t]/g, "")).toContain("Calle Mayor 1");
    } finally {
      if (before === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = before;
    }
  });

  it("the confirmation email carries them, and until when a mistake can be undone", async () => {
    const email: any = Object.create(EmailService.prototype);
    let sent: any;
    email.sendEmail = async (o: any) => ((sent = o), { success: true });
    const data = {
      clientName: "Ana", clientEmail: "ana@example.com", serviceName: "Corte", professionalName: "Eva",
      date: "viernes, 8 de enero de 2027", time: "12:00", salonName: "Drago",
      cancelUrl: "https://app.example.test/public/cita/x", minCancelHours: 24, cancelUntil: "09:15",
      calendar: { google: "https://calendar.google.com/calendar/render?a=1&b=2", file: "https://api.example.test/cita.ics" },
    };
    await email.sendAppointmentConfirmation(data);
    expect(sent.text).toContain("puedes cancelarla online hasta las 09:15");
    expect(sent.text).not.toContain("24 h antes");
    expect(sent.text).toContain("iPhone, Outlook y otros: https://api.example.test/cita.ics");
    expect(sent.html).toContain("render?a=1&amp;b=2");
    await email.sendAppointmentConfirmation({ ...data, pending: true, calendar: undefined });
    expect(sent.html).not.toContain("calendario");
  });
});
