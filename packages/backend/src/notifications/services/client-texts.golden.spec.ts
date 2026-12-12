/**
 * What a salon's client receives, letter by letter.
 *
 * The emails and SMS to the client used to be typed into email.service.ts and
 * sms.service.ts; they are now read from the catalogue
 * (translations/locales). This file was written BEFORE that move and its
 * snapshot was taken from the old code: moving a sentence to the catalogue
 * must not change a comma of what goes out, and this is what says so.
 *
 * A change to the snapshot is a change to what clients read. Make it on
 * purpose (`jest -u`) and read the diff.
 */

import { EmailService, AppointmentEmailData } from "./email.service";
import { SmsService, AppointmentSmsData } from "./sms.service";

function emailService() {
  const values: Record<string, string | undefined> = {
    RESEND_API_KEY: "re_test_key",
    EMAIL_FROM: "Reservas <citas@example.test>",
  };
  const config = { get: (key: string) => values[key] } as any;
  const prisma = { emailSuppression: { findFirst: async () => null }, user: { findFirst: async () => null } } as any;
  const service = new EmailService(config, { translate: () => "translated" } as any, prisma);
  const calls: any[] = [];
  (service as any).resend = {
    emails: {
      send: async (payload: any) => {
        calls.push(payload);
        return { data: { id: `resend-${calls.length}` }, error: null };
      },
    },
  };
  (service as any).resendKey = values.RESEND_API_KEY;
  // The review request asks whether the address bounced; it did not.
  (service as any).shouldSkipBouncedUser = async () => false;
  return { service, calls };
}

/** What went out: subject, HTML and text. The attachment's bytes are not text. */
function sent(calls: any[]) {
  expect(calls).toHaveLength(1);
  const { subject, html, text } = calls[0];
  return { subject, html, text };
}

function appointment(overrides: Partial<AppointmentEmailData> = {}): AppointmentEmailData {
  return {
    clientName: "Ana García",
    clientEmail: "ana@example.test",
    serviceName: "Corte & peinado",
    professionalName: "Lucía Pérez",
    date: "2026-11-02",
    time: "10:30",
    salonName: "Salón Lucía",
    salonAddress: "Calle Mayor 1, Madrid",
    salonPhone: "+34 600 000 000",
    salonEmail: "hola@salon.example",
    ...overrides,
  };
}

const APPOINTMENT_EMAILS: Array<[string, (s: EmailService) => Promise<unknown>]> = [
  ["confirmation", (s) => s.sendAppointmentConfirmation(appointment())],
  [
    "confirmation with a cancel link and a 24 h deadline",
    (s) => s.sendAppointmentConfirmation(appointment({ cancelUrl: "https://salon.example/c/abc", minCancelHours: 24 })),
  ],
  [
    "confirmation with a cancel link up to the time of the appointment",
    (s) => s.sendAppointmentConfirmation(appointment({ cancelUrl: "https://salon.example/c/abc", minCancelHours: 0 })),
  ],
  [
    "confirmation with a cancel link and the salon's own policy (no deadline line)",
    (s) => s.sendAppointmentConfirmation(appointment({ cancelUrl: "https://salon.example/c/abc" })),
  ],
  ["request received (pending)", (s) => s.sendAppointmentConfirmation(appointment({ pending: true }))],
  [
    "request received (pending) with a cancel link",
    (s) =>
      s.sendAppointmentConfirmation(
        appointment({ pending: true, cancelUrl: "https://salon.example/c/abc", minCancelHours: 12 }),
      ),
  ],
  [
    "confirmation at one of several locations, salon without address or phone",
    (s) =>
      s.sendAppointmentConfirmation(
        appointment({ locationName: "Centro", salonAddress: undefined, salonPhone: undefined }),
      ),
  ],
  ["not confirmed in time", (s) => s.sendBookingNotConfirmed(appointment())],
  [
    "not confirmed in time, with a booking page",
    (s) => s.sendBookingNotConfirmed(appointment({ bookingUrl: "https://salon.example/reservar" })),
  ],
  ["24 h reminder", (s) => s.sendAppointmentReminder(appointment(), 24)],
  ["1 h reminder", (s) => s.sendAppointmentReminder(appointment(), 1)],
  ["cancellation", (s) => s.sendAppointmentCancellation(appointment())],
  [
    "cancellation with a reason and a booking page",
    (s) =>
      s.sendAppointmentCancellation(
        appointment({ bookingUrl: "https://salon.example/reservar" }),
        "La profesional está enferma",
      ),
  ],
  ["change of date", (s) => s.sendAppointmentRescheduled(appointment(), "2026-10-30", "17:00")],
];

describe("emails to the client, letter by letter", () => {
  it.each(APPOINTMENT_EMAILS)("appointment: %s", async (_label, send) => {
    const { service, calls } = emailService();
    await send(service);
    expect(sent(calls)).toMatchSnapshot();
  });

  const review = {
    to: "ana@example.test",
    clientName: "Ana García",
    serviceName: "Corte & peinado",
    salonName: "Salón Lucía",
    reviewUrl: "https://salon.example/opinion/abc",
    optOutUrl: "https://salon.example/opinion/baja/abc",
  };

  it.each([
    ["with the client's name", review],
    ["without a name", { ...review, clientName: "" }],
    ["with her points and the expiry rule", { ...review, loyalty: { balance: 1250, expiryRule: "Los puntos caducan a los 12 meses" } }],
    ["with one point and no expiry rule", { ...review, loyalty: { balance: 1, expiryRule: null } }],
  ])("review request: %s", async (_label, data) => {
    const { service, calls } = emailService();
    await service.sendReviewRequest(data);
    expect(sent(calls)).toMatchSnapshot();
  });

  const invoice = {
    to: "ana@example.test",
    recipientName: "Ana García",
    salonName: "Salón Lucía",
    salonEmail: "hola@salon.example",
    title: "Factura simplificada",
    number: "A-2026-000123",
    issueDate: "02/11/2026",
    total: "30,00 €",
    pdf: Buffer.from("pdf"),
    filename: "factura-A-2026-000123.pdf",
  };

  it.each([
    ["to a named client", invoice],
    ["without a name", { ...invoice, recipientName: "" }],
    [
      "with points earned, the balance and the expiry rule",
      { ...invoice, loyalty: { pointsEarned: 30, balance: 1030, expiryRule: "Los puntos caducan a los 12 meses" } },
    ],
    ["with a balance and nothing earned (one point)", { ...invoice, loyalty: { pointsEarned: 0, balance: 1, expiryRule: null } }],
    ["with points taken away (negative balance)", { ...invoice, loyalty: { pointsEarned: 1, balance: -30, expiryRule: null } }],
  ])("invoice: %s", async (_label, data) => {
    const { service, calls } = emailService();
    await service.sendInvoice(data);
    expect(sent(calls)).toMatchSnapshot();
  });
});

function smsService() {
  const config = { get: () => undefined } as any;
  return new SmsService(config, {} as any) as any;
}

function sms(overrides: Partial<AppointmentSmsData> = {}): AppointmentSmsData {
  return {
    clientName: "Ana García",
    clientPhone: "+34600000000",
    serviceName: "Corte",
    professionalName: "Lucía",
    date: "2026-11-02",
    time: "10:30",
    salonName: "Salón Lucía",
    ...overrides,
  } as AppointmentSmsData;
}

/** A service name long enough to push every message past 160 characters. */
const LONG = { serviceName: "Tratamiento de queratina con corte, peinado y mascarilla reparadora", professionalName: "María de los Ángeles Fernández" };
const VERY_LONG = { ...LONG, serviceName: `${LONG.serviceName} con alisado y recogido de fiesta para evento especial` };
const LINK = { cancelUrl: "https://salon.example/c/abc" };

describe("SMS to the client, letter by letter", () => {
  const s = smsService();
  const BODIES: Array<[string, () => string]> = [
    ["confirmation", () => s.generateConfirmationBody(sms())],
    ["confirmation with a cancel link", () => s.generateConfirmationBody(sms(LINK))],
    ["confirmation, long", () => s.generateConfirmationBody(sms(LONG))],
    ["confirmation, long, with a cancel link", () => s.generateConfirmationBody(sms({ ...VERY_LONG, ...LINK }))],
    ["request received (pending)", () => s.generateConfirmationBody(sms({ pending: true } as any))],
    ["request received (pending), long, with a cancel link", () => s.generateConfirmationBody(sms({ pending: true, ...LONG, ...LINK } as any))],
    ["salon without a name", () => s.generateConfirmationBody(sms({ salonName: "" }))],
    ["not confirmed in time", () => s.generateNotConfirmedBody(sms())],
    ["not confirmed in time, long salon name", () => s.generateNotConfirmedBody(sms({ salonName: "Centro de Estética y Peluquería Avanzada" , date: "2026-09-30" }))],
    ["1 h reminder", () => s.generateReminderBody(sms(), 1)],
    ["1 h reminder, long", () => s.generateReminderBody(sms(VERY_LONG), 1)],
    ["24 h reminder", () => s.generateReminderBody(sms(), 24)],
    ["24 h reminder, long", () => s.generateReminderBody(sms(VERY_LONG), 24)],
    ["cancellation", () => s.generateCancellationBody(sms())],
    ["cancellation with a reason", () => s.generateCancellationBody(sms(), "La profesional está enferma")],
    ["cancellation with a long reason", () => s.generateCancellationBody(sms(), "La profesional está enferma y no hay nadie más en el salón que pueda atenderte ese día, lo sentimos mucho")],
    ["change of date", () => s.generateRescheduledBody(sms(), "2026-10-30", "17:00")],
    ["change of date, long", () => s.generateRescheduledBody(sms(VERY_LONG), "2026-10-30", "17:00")],
  ];

  it.each(BODIES)("%s", (_label, body) => {
    expect(body()).toMatchSnapshot();
  });

  it("the long cases really take the short wording (each is a different sentence from its normal one)", () => {
    expect(s.generateReminderBody(sms(VERY_LONG), 1)).toContain("Cita en 1 hora");
    expect(s.generateReminderBody(sms(VERY_LONG), 24)).not.toContain("¡Te esperamos!");
    expect(s.generateRescheduledBody(sms(VERY_LONG), "2026-10-30", "17:00")).toContain("Cita cambiada");
    expect(s.generateConfirmationBody(sms(LONG))).toContain("Cita confirmada.");
    expect(s.generateConfirmationBody(sms({ ...VERY_LONG, ...LINK }))).toContain("Cita confirmada el");
    expect(s.generateCancellationBody(sms(), "x".repeat(200))).toContain("Contáctanos para pedir otra.");
    expect(s.generateNotConfirmedBody(sms({ salonName: "Centro de Estética y Peluquería Avanzada", date: "2026-09-30" }))).toContain("No hemos podido");
  });
});
