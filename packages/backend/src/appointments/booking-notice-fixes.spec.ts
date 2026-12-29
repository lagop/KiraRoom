import { EmailService } from "../notifications/services/email.service";
import { AppointmentsService } from "./appointments.service";
import { namesSomeoneElse } from "./booked-for";
import { liveCancelUrl, onlineCancelTimes } from "./public-cancel-link";

/**
 * What the simulated salons of December 2026 found in a booking's notices:
 * no word of the money paid online or given back, a cancel link that no
 * longer cancelled, and the second child's name lost.
 */

describe("a booking made for someone else with the same phone", () => {
  it.each([
    ["Hugo", "Lucía", true],
    ["Lucia", "Lucía", false],
    ["MARI", "Mari Carmen", false],
    ["Mari Carmen", "Mari", false],
    ["", "Lucía", false],
    ["Ana", "Anabel", true],
  ])("%s on the file of %s: %s", (typed, onFile, expected) => {
    expect(namesSomeoneElse(typed, onFile)).toBe(expected);
  });
});

describe("liveCancelUrl: her link only while it cancels", () => {
  const before = process.env.JWT_SECRET;
  beforeAll(() => (process.env.JWT_SECRET = "secret-for-this-test"));
  afterAll(() => {
    if (before === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = before;
  });
  const booking = {
    id: "11111111-1111-4111-8111-111111111111",
    source: "online",
    scheduledDate: new Date("2027-01-08T00:00:00.000Z"),
    scheduledTime: "12:00", // 11:00Z in Madrid
    tenant: { minCancelHours: 24, timezone: "Europe/Madrid" },
  };
  it("is there with more notice than the salon asks for", () => {
    expect(liveCancelUrl(booking, Date.parse("2027-01-07T10:59:00Z"))).toContain("/public/cita/");
  });
  it("is not there with less", () => {
    expect(liveCancelUrl(booking, Date.parse("2027-01-07T11:01:00Z"))).toBeUndefined();
  });
  it("is there for 15 minutes after booking, however near it is, and never past its hour", () => {
    const at = (iso: string) => Date.parse(iso);
    const mistake = { ...booking, createdAt: new Date("2027-01-08T08:00:00Z") };
    expect(liveCancelUrl(mistake, at("2027-01-08T08:14:59Z"))).toContain("/public/cita/");
    expect(onlineCancelTimes(mistake, at("2027-01-08T08:05:00Z")).graceUntil).toEqual(new Date("2027-01-08T08:15:00Z"));
    expect(liveCancelUrl(mistake, at("2027-01-08T08:15:00Z"))).toBeUndefined();
    // Booked at 10:50Z for 11:00Z: until it starts.
    const lastMinute = { ...booking, createdAt: "2027-01-08T10:50:00Z" };
    expect(onlineCancelTimes(lastMinute, at("2027-01-08T10:55:00Z")).graceUntil).toEqual(new Date("2027-01-08T11:00:00Z"));
    expect(onlineCancelTimes(lastMinute, at("2027-01-08T11:00:00Z")).open).toBe(false);
  });
  it("counts from the payment when she paid online", () => {
    const paid = { ...booking, createdAt: "2027-01-08T08:00:00Z", onlinePaidAt: "2027-01-08T08:20:00Z" };
    expect(liveCancelUrl(paid, Date.parse("2027-01-08T08:30:00Z"))).toContain("/public/cita/");
    expect(liveCancelUrl(paid, Date.parse("2027-01-08T08:36:00Z"))).toBeUndefined();
  });
  it("names no deadline of minutes with notice enough", () => {
    const early = { ...booking, createdAt: "2027-01-01T08:00:00Z" };
    expect(onlineCancelTimes(early, Date.parse("2027-01-01T08:01:00Z"))).toEqual({ open: true, graceUntil: null });
  });
  it("is there to the last minute when the salon asks for no notice", () => {
    const free = { ...booking, tenant: { minCancelHours: 0, timezone: "Europe/Madrid" } };
    expect(liveCancelUrl(free, Date.parse("2027-01-08T10:59:00Z"))).toContain("/public/cita/");
  });
  it("is not for a booking the team made", () => {
    expect(liveCancelUrl({ ...booking, source: "staff" }, Date.parse("2027-01-01T00:00:00Z"))).toBeUndefined();
  });
});

describe("the money in her emails", () => {
  const service = (onlinePayments?: unknown) => {
    const stub = {} as any;
    return new AppointmentsService(
      {} as any, stub, stub, stub, stub, stub, stub,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, onlinePayments as any,
    ) as any;
  };
  const plain = (s?: string) => s?.replace(/\u00a0|\u202f/g, " ");
  const salon = { country: "ES", currency: "EUR", fiscalSettings: { pricesIncludeTax: true, defaultTaxRate: 21 } };

  it("a deposit: the price, what she paid and what is left", () => {
    const out = service().paidMoneyForEmail({ totalAmount: 4800, amountPaid: 2000, tenant: salon });
    expect([out.total, out.paid, out.due].map(plain)).toEqual(["48,00 €", "20,00 €", "28,00 €"]);
  });

  it("in money, for a salon that writes its prices without the tax", () => {
    const base = { ...salon, fiscalSettings: { pricesIncludeTax: false, defaultTaxRate: 21 } };
    const out = service().paidMoneyForEmail({ totalAmount: 4000, amountPaid: 1000, tenant: base });
    expect([out.total, out.due].map(plain)).toEqual(["48,40 €", "38,40 €"]);
  });

  it("nothing paid online: the price alone, and nothing without one", () => {
    const money = service().paidMoneyForEmail({ totalAmount: 4800, amountPaid: 0, tenant: salon });
    expect(Object.keys(money)).toEqual(["total"]);
    expect(plain(money.total)).toBe("48,00 €");
    expect(service().paidMoneyForEmail({ totalAmount: 0, amountPaid: 0, tenant: salon })).toEqual({});
  });

  it("cancelled: what went back, or what did not", async () => {
    const left = (cents: number) => ({ refundableOnCancellation: async () => cents });
    const apt = { id: "a1", tenantId: "t1", tenant: salon };
    expect(plain((await service(left(0)).cancelledMoneyForEmail(apt, 2000)).refunded)).toBe("20,00 €");
    expect(plain((await service(left(2000)).cancelledMoneyForEmail(apt, 0)).notRefunded)).toBe("20,00 €");
    expect(await service(left(0)).cancelledMoneyForEmail(apt, 0)).toEqual({});
    expect(await service().cancelledMoneyForEmail(apt, 0)).toEqual({});
  });

  it("the refund is made before she is told", async () => {
    const order: string[] = [];
    const svc = service({
      refundForCancellation: async () => {
        order.push("refund");
        return { refundedCents: 2000, failed: 0 };
      },
    });
    svc.findOne = async () => ({ id: "a1", tenantId: "t1", status: "confirmed" });
    svc.prepareStatusChange = async () => ({ status: "cancelled" });
    svc.enrichAppointment = (a: any) => ({ ...a });
    svc.chargeBasisOf = async () => null;
    svc.prisma = { appointment: { update: async () => ({ id: "a1", tenantId: "t1", status: "cancelled" }) } };
    svc.afterStatusChange = async (...args: any[]) => void order.push(`told ${args[5]}`);
    await svc.changeStatus({ id: "u1", tenantId: "t1" }, "a1", "cancelled", {});
    expect(order).toEqual(["refund", "told 2000"]);
  });

  describe("as they are written", () => {
    const sent: any[] = [];
    const email = Object.assign(Object.create(EmailService.prototype), {
      sendEmail: async (m: any) => (sent.push(m), { success: true }),
      shouldSkipBouncedUser: async () => false,
      salonSender: () => ({}),
    }) as EmailService;
    const data = {
      clientName: "Vera", clientEmail: "vera@example.test", serviceName: "Color", professionalName: "Ana",
      date: "viernes, 8 de enero de 2027", time: "12:00", salonName: "Nogal <&> Co",
    };
    beforeEach(() => (sent.length = 0));

    it("the confirmation has the three amounts, in the HTML and in the text", async () => {
      await email.sendAppointmentConfirmation({ ...data, total: "48,00 €", paid: "20,00 €", due: "28,00 €" });
      expect(sent[0].text).toContain("Precio: 48,00 €\nPagado online: 20,00 €\nPendiente, en el salón: 28,00 €");
      expect(sent[0].html).toContain("Pagado online");
      await email.sendAppointmentConfirmation(data);
      expect(sent[1].text).not.toMatch(/Precio|Pagado|Pendiente, en/);
    });

    it("the cancellation says it is on its way back, or whom to ask", async () => {
      await email.sendAppointmentCancellation({ ...data, refunded: "20,00 €" }, "Enferma");
      expect(sent[0].text).toContain("Devuelto a tu tarjeta: 20,00 €");
      expect(sent[0].text).toContain("puede tardar unos días");
      await email.sendAppointmentCancellation({ ...data, notRefunded: "20,00 €" });
      expect(sent[1].text).toContain("No se han devuelto los 20,00 € que pagaste online. Si tienes dudas, habla con Nogal <&> Co.");
      // The salon's name is escaped in the HTML.
      expect(sent[1].html).not.toContain("habla con Nogal <&>");
    });

    it("the owner's email asks her to confirm a booking that waits for her", async () => {
      const alert = {
        to: "o@example.test", kind: "booked" as const, tenantName: "Nogal", clientName: "Vera", serviceName: "Color",
        professionalName: "Ana", date: "2027-01-08", time: "12:00", appointmentUrl: "https://x.test/a", settingsUrl: "https://x.test/s",
      };
      await email.sendSalonBookingAlert({ ...alert, toConfirm: true });
      expect(sent[0].subject).toMatch(/^Por confirmar: Vera/);
      expect(sent[0].text).toContain("Está pendiente hasta que la confirmes o la rechaces.");
      await email.sendSalonBookingAlert(alert);
      expect(sent[1].subject).toMatch(/^Nueva reserva online: Vera/);
    });
  });
});
