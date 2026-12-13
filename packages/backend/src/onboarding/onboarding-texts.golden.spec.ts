/**
 * What the first-steps wizard answers with, word by word: the messages of
 * its form when something is typed wrong, why the test booking is refused,
 * and the link to stop KiraRoom's tips when it is not a valid one.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/onboarding.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * The example services the wizard offers and the note stored on the test
 * booking are content and stored data: they stay in the code, and are held
 * here as well.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./dto/onboarding-wizard.dto";
import { OnboardingNudgeController } from "./onboarding-nudge.controller";
import { OnboardingService } from "./onboarding.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(2500) + " ñ!",
  "no es una fecha",
  "2026-12-24",
  "10:00",
  "25:00",
  "qr_download",
  -5,
  0,
  1,
  4.5,
  10.999,
  2000,
  1e12,
  true,
  [],
  [{}],
  Array.from({ length: 51 }, () => ({})),
  {},
];

function collect(errors: ValidationError[], found: Set<string>): void {
  for (const e of errors) {
    for (const message of Object.values(e.constraints ?? {})) found.add(message);
    collect(e.children ?? [], found);
  }
}

function problemsOf(cls: new () => object, payload: unknown): string[] {
  const found = new Set<string>();
  collect(validateSync(plainToInstance(cls, payload) as object), found);
  return [...found].sort();
}

function messagesOf(cls: new () => object): string[] {
  const fields = [
    ...new Set(
      getMetadataStorage()
        .getTargetValidationMetadatas(cls, "", false, false)
        .map((m) => m.propertyName),
    ),
  ];
  const found = new Set<string>();
  for (const junk of JUNK) {
    const payload = Object.fromEntries(fields.map((f) => [f, junk]));
    collect(validateSync(plainToInstance(cls, payload) as object), found);
  }
  return [...found].sort();
}

/** What a call refuses with: the body of its exception. */
async function answerOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
    return "nothing refused";
  } catch (err) {
    const e = err as { getResponse?: () => unknown; message?: string };
    return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
  }
}

type Row = Record<string, any>;

/**
 * A database that holds nothing: every list is empty, every row missing,
 * every write does nothing. `over` says what a table answers instead (a
 * value, or a function of the query).
 */
function emptyDb(over: Record<string, Row> = {}): any {
  const db: any = new Proxy(
    {},
    {
      get(_target, table: string) {
        if (table === "then") return undefined;
        if (table === "$transaction") return async (fn: (tx: unknown) => unknown) => fn(db);
        return new Proxy(
          {},
          {
            get(_t, method: string) {
              const own = over[table]?.[method];
              if (typeof own === "function") return async (...args: unknown[]) => own(...args);
              if (own !== undefined) return async () => own;
              return async () =>
                method === "findMany"
                  ? []
                  : method === "count"
                    ? 0
                    : method.startsWith("find")
                      ? null
                      : method.endsWith("Many")
                        ? { count: 0 }
                        : {};
            },
          },
        );
      },
    },
  );
  return db;
}

const T = "t1";
const NOW = new Date("2026-10-01T00:00:00.000Z");
const SERVICE = { name: "Corte mujer", durationMinutes: 45, price: 25.5 };
const FIRST = { clientName: "Lucía Ejemplo", serviceName: "Corte mujer", date: "2026-10-20", time: "10:30" };

describe("the wizard's forms, message by message", () => {
  const classes = Object.entries(dtos).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.map(([name]) => name).sort()).toEqual([
      "BookingLinkSharedDto",
      "SubmitOnboardingWizardDto",
      "WizardFirstAppointmentDto",
      "WizardServiceDto",
      "WizardWorkingWeekDto",
    ]);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }

  it("a service, field by field", () => {
    const one = (change: Row) => problemsOf(dtos.SubmitOnboardingWizardDto, { services: [{ ...SERVICE, ...change }] });
    expect([
      ["no name", one({ name: "" })],
      ["a name that is not text", one({ name: 7 })],
      ["a name too long", one({ name: "x".repeat(201) })],
      ["a duration that is not a number", one({ durationMinutes: "media hora" })],
      ["a duration with decimals", one({ durationMinutes: 30.5 })],
      ["a duration too short", one({ durationMinutes: 4 })],
      ["a duration too long", one({ durationMinutes: 1441 })],
      ["a price that is not a number", one({ price: "gratis" })],
      ["a price with three decimals", one({ price: 10.999 })],
      ["a negative price", one({ price: -1 })],
      ["a price too high", one({ price: 1_000_001 })],
      ["a description that is not text", one({ description: 7 })],
      ["a description too long", one({ description: "x".repeat(2001) })],
      ["numbers sent as text", one({ durationMinutes: "45", price: "25.50" })],
      ["nothing wrong", one({})],
    ]).toMatchSnapshot();
  });

  it("the list of services", () => {
    expect([
      ["not a list", problemsOf(dtos.SubmitOnboardingWizardDto, { services: "corte" })],
      ["too many", problemsOf(dtos.SubmitOnboardingWizardDto, { services: Array.from({ length: 51 }, () => SERVICE) })],
      ["fifty", problemsOf(dtos.SubmitOnboardingWizardDto, { services: Array.from({ length: 50 }, () => SERVICE) })],
    ]).toMatchSnapshot();
  });

  it("the test booking, field by field", () => {
    const one = (change: Row) => problemsOf(dtos.SubmitOnboardingWizardDto, { firstAppointment: { ...FIRST, ...change } });
    expect([
      ["no client name", one({ clientName: "" })],
      ["a client name that is not text", one({ clientName: 7 })],
      ["a client name too long", one({ clientName: "x".repeat(201) })],
      ["no service", one({ serviceName: "" })],
      ["a service that is not text", one({ serviceName: 7 })],
      ["a service name too long", one({ serviceName: "x".repeat(201) })],
      ["a date that is not one", one({ date: "mañana" })],
      ["no date", one({ date: undefined })],
      ["an hour that is not one", one({ time: "10h" })],
      ["an hour past 23:59", one({ time: "24:00" })],
      ["nothing wrong", one({})],
    ]).toMatchSnapshot();
  });

  it("the salon's week", () => {
    const week = (openingHours: unknown) => problemsOf(dtos.SubmitOnboardingWizardDto, { openingHours });
    expect([
      ["not a list", week("de lunes a viernes")],
      ["a day in Spanish", week([{ day: "lunes", openTime: "09:00", closeTime: "14:00" }])],
      ["an hour that is not one", week([{ day: "monday", openTime: "9h", closeTime: "14:00" }])],
      ["ends before it starts", week([{ day: "saturday", openTime: "14:00", closeTime: "09:00" }])],
      [
        "two shifts that overlap",
        week([
          { day: "wednesday", openTime: "09:00", closeTime: "14:00" },
          { day: "wednesday", openTime: "13:00", closeTime: "20:00" },
        ]),
      ],
      ["the old format, an hour that is not one", problemsOf(dtos.SubmitOnboardingWizardDto, { workingHours: { mon: { open: "9", close: "14:00" } } })],
      ["nothing wrong", week([{ day: "monday", openTime: "09:00", closeTime: "14:00" }])],
    ]).toMatchSnapshot();
  });

  it("what was taken from Compartir", () => {
    expect([
      problemsOf(dtos.BookingLinkSharedDto, { how: "fax" }),
      problemsOf(dtos.BookingLinkSharedDto, { how: 7 }),
      problemsOf(dtos.BookingLinkSharedDto, { how: "link_copy" }),
      problemsOf(dtos.BookingLinkSharedDto, {}),
    ]).toMatchSnapshot();
  });
});

describe("why the wizard refuses what was sent", () => {
  const tenant = { id: T, country: "ES", timezone: "Europe/Madrid", currency: "EUR" };
  const existing = [{ id: "s1", name: "Corte mujer", duration: 45, price: "25.50", isActive: true }];
  const carmen = { id: "p1", firstName: "Carmen", lastName: "Sánchez" };
  const wizard = (over: Record<string, Row> = {}) =>
    new OnboardingService(emptyDb({ tenant: { findUnique: tenant }, service: { findMany: existing }, ...over }), {
      detect: async () => undefined,
      detectAll: async () => ({}),
    } as any);
  const submit = (svc: OnboardingService, payload: Row) => answerOf(() => svc.submitWizard(T, payload as any, NOW));

  it("a salon that is not there", async () => {
    const nowhere = new OnboardingService(emptyDb(), {} as any);
    expect([await submit(nowhere, {}), await answerOf(() => nowhere.getWizard(T))]).toMatchSnapshot();
  });

  it("the date and hour of the test booking", async () => {
    expect([
      ["a date that is not one", await submit(wizard(), { firstAppointment: { ...FIRST, date: "20/10/2026" } })],
      ["no date", await submit(wizard(), { firstAppointment: { ...FIRST, date: undefined } })],
      ["an hour that is not one", await submit(wizard(), { firstAppointment: { ...FIRST, time: "10h" } })],
      ["no hour", await submit(wizard(), { firstAppointment: { ...FIRST, time: undefined } })],
    ]).toMatchSnapshot();
  });

  it("a week that cannot be stored", async () => {
    expect([
      [
        "a day that closes before it opens",
        await submit(wizard(), { workingHours: { mon: { open: "18:00", close: "09:00" }, sat: { open: "10:00", close: "14:00" } } }),
      ],
      [
        "two shifts that overlap",
        await submit(wizard(), {
          openingHours: [
            { day: "sunday", openTime: "09:00", closeTime: "14:00" },
            { day: "sunday", openTime: "13:30", closeTime: "20:00" },
          ],
        }),
      ],
      ["an hour that is not one", await submit(wizard(), { openingHours: [{ day: "thursday", openTime: "nueve", closeTime: "14:00" }] })],
    ]).toMatchSnapshot();
  });

  it("a test booking in the past, or on top of another appointment", async () => {
    const staffed = (sameDay: Row[], professional: Row | null = carmen) =>
      wizard({ professional: { findFirst: professional }, appointment: { findMany: sameDay } });
    const at = (scheduledTime: string, duration = 60, more: Row = {}) => ({ scheduledTime, duration, ...more });
    expect([
      ["yesterday", await submit(staffed([]), { firstAppointment: { ...FIRST, date: "2026-09-30" } })],
      ["today, an hour already gone", await submit(staffed([]), { firstAppointment: { ...FIRST, date: "2026-10-01", time: "01:00" } })],
      ["on top of one that starts before", await submit(staffed([at("10:00")]), { firstAppointment: FIRST })],
      ["on top of one that starts during it", await submit(staffed([at("11:00:00")]), { firstAppointment: FIRST })],
      ["on top of one at a single-digit hour", await submit(staffed([at("9:50", 60)]), { firstAppointment: FIRST })],
      [
        "a professional with no last name",
        await submit(staffed([at("10:30")], { id: "p1", firstName: "Carmen", lastName: "" }), { firstAppointment: FIRST }),
      ],
      [
        "a professional whose name has signs",
        await submit(staffed([at("10:30")], { id: "p1", firstName: "{name}", lastName: "& <b>" }), { firstAppointment: FIRST }),
      ],
      ["touching another: nothing wrong", await submit(staffed([at("09:30"), at("11:15")]), { firstAppointment: FIRST })],
      ["nobody to do it: nothing refused", await submit(staffed([], null), { firstAppointment: FIRST })],
      ["a service the salon does not have: nothing refused", await submit(staffed([]), { firstAppointment: { ...FIRST, serviceName: "Mechas" } })],
    ]).toMatchSnapshot();
  });

  it("skipping a step", async () => {
    const steps = (def: Row | null) => new OnboardingService(emptyDb({ onboardingStepDef: { findUnique: def } }), {} as any);
    expect([
      ["a step that does not exist", await answerOf(() => steps(null).skipStep(T, "nada"))],
      ["a mandatory step", await answerOf(() => steps({ key: "service_create", group: "linear_required" }).skipStep(T, "service_create"))],
    ]).toMatchSnapshot();
  });
});

describe("what the wizard writes that stays in the code", () => {
  it("the example services it offers", async () => {
    const svc = new OnboardingService(emptyDb({ tenant: { findUnique: { id: T, country: "ES", timezone: "Europe/Madrid", openingHours: null } } }), {} as any);
    const out = (await svc.getWizard(T)) as Row;
    expect(out.serviceTemplates ?? out.templates ?? Object.keys(out)).toMatchSnapshot();
  });

  it("the test booking and its client, as stored", async () => {
    const written: Array<[string, Row]> = [];
    const keep = (what: string) => (args: Row) => {
      written.push([what, args.data]);
      return { id: `${what}-1`, ...args.data };
    };
    const svc = new OnboardingService(
      emptyDb({
        tenant: { findUnique: { id: T, country: "ES", timezone: "Europe/Madrid", currency: "EUR" } },
        service: { findMany: [{ id: "s1", name: "Corte mujer", duration: 45, price: "25.50", isActive: true }] },
        professional: { findFirst: { id: "p1", firstName: "Carmen", lastName: "Sánchez" } },
        client: { create: keep("client") },
        appointment: { create: keep("appointment") },
      }),
      { detect: async () => undefined, detectAll: async () => ({}) } as any,
    );
    await svc.submitWizard(T, { firstAppointment: FIRST } as any, NOW);
    const texts = written.map(([what, data]) => [
      what,
      Object.fromEntries(
        Object.entries(data as Row).filter(([k, v]) => typeof v === "string" && ["firstName", "lastName", "notes", "source", "status"].includes(k)),
      ),
    ]);
    expect(texts).toMatchSnapshot();
  });
});

describe("the link to stop KiraRoom's tips", () => {
  it("one that is not valid", async () => {
    const controller = new OnboardingNudgeController({ describe: async () => null, unsubscribe: async () => null } as any);
    expect([
      ["opening it", await answerOf(() => controller.describe("no-es-un-enlace"))],
      ["confirming it", await answerOf(() => controller.unsubscribe("no-es-un-enlace"))],
    ]).toMatchSnapshot();
  });
});
