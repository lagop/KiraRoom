/**
 * What the agenda answers with, word by word: the messages of the booking
 * and appointment forms when something is typed wrong, and the reasons a
 * change of status, a move or a delete is refused.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/appointment.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon or its client reads.
 * Make it on purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import { AppointmentStatus } from "@prisma/client";
import * as statusDtos from "./dto/appointment-status.dto";
import * as bookingDtos from "./dto/book-appointment.dto";
import * as updateDtos from "./dto/update-appointment.dto";
import * as serviceDtos from "./dto/appointment-services.dto";
import * as paymentDtos from "./dto/update-appointment-payment.dto";
import { appointmentDeleteBlocker } from "./appointment-delete";
import { concurrentChange, transitionRefusal } from "./appointment-status";
import { NO_SHOW_BEFORE_START_MESSAGE } from "./no-show-timing";
import { Busy, rescheduleProblem } from "./reschedule-check";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(6000) + " ñ!",
  "no es una fecha",
  -5,
  0,
  1000.12345,
  1e12,
  true,
  [],
  [{}],
  {},
  { firstName: 5, lastName: 5, email: "x", phone: "x".repeat(40) },
  { firstName: "", lastName: "y".repeat(200), email: "", phone: "1" },
];

function messagesOf(cls: new () => object): string[] {
  const fields = [
    ...new Set(
      getMetadataStorage()
        .getTargetValidationMetadatas(cls, "", false, false)
        .map((m) => m.propertyName),
    ),
  ];
  const found = new Set<string>();
  const collect = (errors: ValidationError[]) => {
    for (const e of errors) {
      for (const message of Object.values(e.constraints ?? {})) found.add(message);
      collect(e.children ?? []);
    }
  };
  for (const junk of JUNK) {
    const payload = Object.fromEntries(fields.map((f) => [f, junk]));
    collect(validateSync(plainToInstance(cls, payload) as object));
  }
  return [...found].sort();
}

describe("appointment forms, message by message", () => {
  const classes = Object.entries({
    ...statusDtos,
    ...bookingDtos,
    ...updateDtos,
    ...serviceDtos,
    ...paymentDtos,
  }).filter(([name, value]) => typeof value === "function" && /Dto$/.test(name)) as Array<
    [string, new () => object]
  >;

  it("there are forms to check", () => {
    expect(classes.length).toBeGreaterThan(5);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }
});

describe("why a change of status is refused", () => {
  const statuses = Object.values(AppointmentStatus);

  it("every pair of statuses", () => {
    const lines: string[] = [];
    for (const from of statuses) for (const to of statuses) lines.push(`${from} → ${to}: ${transitionRefusal(from, to)}`);
    expect(lines).toMatchSnapshot();
  });

  it("a status that changed meanwhile", () => {
    expect(concurrentChange().getResponse()).toMatchSnapshot();
  });

  it("a no-show before the appointment begins", () => {
    expect(NO_SHOW_BEFORE_START_MESSAGE).toMatchSnapshot();
  });
});

describe("why an appointment cannot be deleted", () => {
  const prisma = (payments: number, invoices: number) =>
    ({
      payment: { count: async () => payments },
      invoice: { count: async () => invoices },
    }) as never;
  const base = { id: "a1", tenantId: "t1" };

  it("every reason", async () => {
    expect([
      await appointmentDeleteBlocker(prisma(0, 0), { ...base, status: "completed" }),
      await appointmentDeleteBlocker(prisma(0, 0), { ...base, status: "confirmed", depositPaid: true }),
      await appointmentDeleteBlocker(prisma(2, 0), { ...base, status: "confirmed" }),
      await appointmentDeleteBlocker(prisma(0, 1), { ...base, status: "cancelled" }),
      await appointmentDeleteBlocker(prisma(0, 0), { ...base, status: "pending" }),
    ]).toMatchSnapshot();
  });
});

describe("why an appointment cannot be put at a time", () => {
  const day = [{ startMinutes: 10 * 60, endMinutes: 14 * 60 }, { startMinutes: 17 * 60, endMinutes: 20 * 60 }];
  const ok = {
    startMinutes: 11 * 60,
    durationMinutes: 60,
    professionalShifts: day,
    professionalName: "Ana",
    salonShifts: day,
    others: [] as Busy[],
    inPast: false,
  };
  const busy = (over: Partial<Busy>): Busy => ({ scheduledTime: "11:30", duration: 30, ...over });

  it("every reason", () => {
    const cases: Record<string, Parameters<typeof rescheduleProblem>[0]> = {
      fits: ok,
      badTime: { ...ok, startMinutes: null },
      pastMove: { ...ok, inPast: true },
      pastCreate: { ...ok, inPast: true, action: "create" },
      pastSkipped: { ...ok, inPast: true, skipHours: true },
      nextDay: { ...ok, startMinutes: 23 * 60 + 30 },
      timeOff: { ...ok, timeOff: "Ana está de vacaciones ese día." },
      salonClosed: { ...ok, salonShifts: [] },
      notWorking: { ...ok, professionalShifts: [] },
      outsideShift: { ...ok, startMinutes: 13 * 60 + 30 },
      outsideSalon: { ...ok, startMinutes: 13 * 60 + 30, professionalShifts: undefined },
      clash: { ...ok, others: [busy({})] },
      clashNamed: { ...ok, others: [busy({ clientName: "Marta" })] },
      clashSkipHours: { ...ok, skipHours: true, inPast: true, others: [busy({ clientName: "Marta" })] },
      cleanupOfOther: { ...ok, others: [busy({ scheduledTime: "10:45", duration: 30, cleanup: true })] },
      cleanupOfOtherNamed: {
        ...ok,
        others: [busy({ scheduledTime: "10:45", duration: 30, cleanup: true, clientName: "Marta" })],
      },
      ownCleanup: { ...ok, cleanupMinutes: 15, others: [busy({ scheduledTime: "12:05" })] },
      ownCleanupNamed: { ...ok, cleanupMinutes: 15, others: [busy({ scheduledTime: "12:05", clientName: "Marta" })] },
    };
    expect(
      Object.fromEntries(Object.entries(cases).map(([name, input]) => [name, rescheduleProblem(input)])),
    ).toMatchSnapshot();
  });
});
