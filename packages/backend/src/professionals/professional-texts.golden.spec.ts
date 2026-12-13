/**
 * What the professionals' API answers with, word by word: the messages of
 * its forms when something is typed wrong, why a weekly schedule cannot be
 * stored (the salon's own hours and the onboarding wizard read those too),
 * the plan's limit on active professionals and "not found".
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/professional.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./dto";
import { assertProfessionalSlot } from "./professional-limit";
import { ProfessionalsController } from "./professionals.controller";
import { ProfessionalsService } from "./professionals.service";
import { MAX_WORKING_HOURS_ENTRIES, workingHoursProblem } from "./working-hours-input";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "no es un email",
  "ana@salon.example",
  "2026-12-24",
  "10:00",
  "full",
  -5,
  0,
  1.5,
  101,
  1e12,
  true,
  [],
  [{}],
  ["a"],
  {},
];

function collect(errors: ValidationError[], found: Set<string>): void {
  for (const e of errors) {
    for (const message of Object.values(e.constraints ?? {})) found.add(message);
    collect(e.children ?? [], found);
  }
}

function messagesOf(cls: new () => object, extra: Array<Record<string, unknown>> = []): string[] {
  const fields = [
    ...new Set(
      getMetadataStorage()
        .getTargetValidationMetadatas(cls, "", false, false)
        .map((m) => m.propertyName),
    ),
  ];
  const found = new Set<string>();
  const payloads = [...JUNK.map((junk) => Object.fromEntries(fields.map((f) => [f, junk]))), ...extra];
  for (const payload of payloads) collect(validateSync(plainToInstance(cls, payload) as object), found);
  return [...found].sort();
}

/** What a call refuses with: the body of its exception. */
async function answerOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
    return "nothing refused";
  } catch (err) {
    const e = err as { getResponse?: () => unknown; message?: string };
    return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
  }
}

const shift = (day: unknown, openTime: unknown, closeTime: unknown) => ({ day, openTime, closeTime });

/** Every way a weekly schedule is refused, and a few that are not. */
const SCHEDULES: Array<[string, unknown]> = [
  ["not a list", "de lunes a viernes"],
  ["not a list: nothing", null],
  ["not a list: an object", { open: "09:00", close: "18:00" }],
  ["too many shifts", Array.from({ length: MAX_WORKING_HOURS_ENTRIES + 1 }, () => shift("monday", "09:00", "10:00"))],
  ["an entry that is not a shift", [shift("monday", "09:00", "14:00"), "martes"]],
  ["an entry with no hours", [{ day: "monday" }]],
  ["an entry with numbers for hours", [shift("monday", 9, 14)]],
  ["a day in Spanish", [shift("lunes", "09:00", "14:00")]],
  ["a day with signs", [shift("{day} <b>", "09:00", "14:00")]],
  ["an empty day", [shift("", "09:00", "14:00")]],
  ["a start hour that is not one", [shift("monday", "9h", "14:00")]],
  ["a start hour with signs", [shift("monday", "{time}", "14:00")]],
  ["an end hour that is not one", [shift("tuesday", "09:00", "25:00")]],
  ["an empty end hour", [shift("tuesday", "09:00", "")]],
  ...["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].flatMap(
    (day): Array<[string, unknown]> => [
      [`${day}: ends before it starts`, [shift(day, "14:00", "09:30")]],
      [`${day}: ends when it starts`, [shift(day, "10:00", "10:00")]],
      [`${day}: two shifts that overlap`, [shift(day, "16:00", "20:00"), shift(day, "09:00", "16:30")]],
    ],
  ),
  ["a day in capitals, ends before it starts", [shift(" Monday ", "14:00", "9:00")]],
  ["three shifts, the last two overlap", [shift("friday", "08:00", "10:00"), shift("friday", "10:00", "13:00"), shift("friday", "12:59", "15:00")]],
  ["nothing wrong: an empty week", []],
  ["nothing wrong: a split day", [shift("monday", "10:00", "14:00"), shift("monday", "14:00", "20:00")]],
  ["nothing wrong: the most shifts", Array.from({ length: MAX_WORKING_HOURS_ENTRIES }, (_x, i) => shift("sunday", `${String(i).padStart(2, "0")}:00`, `${String(i).padStart(2, "0")}:30`))],
];

describe("professionals' forms, message by message", () => {
  const classes = Object.entries(dtos).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.map(([name]) => name).sort()).toEqual(["CreateProfessionalDto", "UpdateProfessionalDto"]);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });

    it(`${name}: a schedule that cannot be stored`, () => {
      const valid = { firstName: "Ana", email: "ana@salon.example" };
      expect(
        SCHEDULES.map(([what, workingHours]) => [what, messagesOf(cls, [{ ...valid, workingHours }])]),
      ).toMatchSnapshot();
    });

    it(`${name}: commissions, locations and how she is shown on the web`, () => {
      const valid = { firstName: "Ana", email: "ana@salon.example" };
      const one = (change: Record<string, unknown>) => {
        const found = new Set<string>();
        collect(validateSync(plainToInstance(cls, { ...valid, ...change }) as object), found);
        return [...found].sort();
      };
      expect([
        ["commission: a word", one({ commissionRate: "mucho" })],
        ["commission: below 0", one({ commissionRate: -1 })],
        ["commission: above 100", one({ commissionRate: 100.5 })],
        ["commission: a numeric string", one({ commissionRate: "12.5" })],
        ["commission: emptied", one({ commissionRate: "" })],
        ["product commission: a word", one({ productCommissionRate: "mucho" })],
        ["product commission: below 0", one({ productCommissionRate: -1 })],
        ["product commission: above 100", one({ productCommissionRate: 101 })],
        ["locations: not ids", one({ locationIds: ["centro", "norte"] })],
        ["main location: not an id", one({ primaryLocationId: "centro" })],
        ["main location: emptied", one({ primaryLocationId: "" })],
        ["web name: another word", one({ webNameDisplay: "apodo" })],
        ["no name", one({ firstName: "" })],
        ["a name that is not text", one({ firstName: 7, lastName: 7 })],
        ["no email", one({ email: "" })],
        ["an email that is not one", one({ email: "ana arroba salon" })],
        ["nothing wrong", one({})],
      ]).toMatchSnapshot();
    });
  }
});

describe("why a weekly schedule cannot be stored", () => {
  it("each rule, in the order it is checked", () => {
    expect(SCHEDULES.map(([what, value]) => [what, workingHoursProblem(value)])).toMatchSnapshot();
  });
});

describe("a schedule refused with no reason found", () => {
  it("says so", () => {
    // The validator's own fallback: what it answers when asked why a value
    // it has nothing against was refused.
    const storage = getMetadataStorage();
    const meta = storage
      .getTargetValidationMetadatas(dtos.CreateProfessionalDto, "", false, false)
      .find((m) => m.propertyName === "workingHours" && m.constraintCls);
    const constraint = storage.getTargetValidatorConstraints(meta!.constraintCls)[0].instance;
    expect([
      constraint.defaultMessage!({ value: [] } as any),
      constraint.defaultMessage!({ value: "de lunes a viernes" } as any),
      constraint.defaultMessage!(undefined as any),
    ]).toMatchSnapshot();
  });
});

describe("the plan's limit on active professionals", () => {
  const db = (tenant: unknown, active: number): any => ({
    tenant: { findUnique: async () => tenant },
    professional: { count: async () => active },
  });
  const paying = (plan: string | null) => ({ plan, subscriptionStatus: "active", trialEnd: null, stripeSubscriptionId: "sub_1" });
  const DAY = 86_400_000;

  it("each plan at its limit", async () => {
    expect([
      ["Esencial, 4 active", await answerOf(() => assertProfessionalSlot(db(paying("esencial"), 4), "t1"))],
      ["Esencial, 9 active", await answerOf(() => assertProfessionalSlot(db(paying("esencial"), 9), "t1"))],
      ["Esencial, 3 active", await answerOf(() => assertProfessionalSlot(db(paying("esencial"), 3), "t1"))],
      ["Pro, 10 active", await answerOf(() => assertProfessionalSlot(db(paying("pro"), 10), "t1"))],
      ["Empresa, 250 active", await answerOf(() => assertProfessionalSlot(db(paying("empresa"), 250), "t1"))],
      ["an old plan name", await answerOf(() => assertProfessionalSlot(db(paying("basic"), 4), "t1"))],
      ["no plan stored", await answerOf(() => assertProfessionalSlot(db(paying(null), 50), "t1"))],
      [
        "a trial with no subscription, 10 active",
        await answerOf(() =>
          assertProfessionalSlot(
            db({ plan: "esencial", subscriptionStatus: "trialing", trialEnd: new Date(Date.now() + DAY), stripeSubscriptionId: null }, 10),
            "t1",
          ),
        ),
      ],
      [
        "a trial that subscribed to Esencial, 4 active",
        await answerOf(() =>
          assertProfessionalSlot(
            db({ plan: "esencial", subscriptionStatus: "trialing", trialEnd: new Date(Date.now() + DAY), stripeSubscriptionId: "sub_1" }, 4),
            "t1",
          ),
        ),
      ],
      ["a salon that is not there", await answerOf(() => assertProfessionalSlot(db(null, 50), "t1"))],
    ]).toMatchSnapshot();
  });
});

describe("a professional that is not there", () => {
  const row = { id: "p1", tenantId: "t1", userId: "u1", firstName: "Ana", lastName: "López", isActive: false, services: [] };
  const service = (found: unknown) => new ProfessionalsService({ professional: { findUnique: async () => found } } as any);
  const controller = (found: unknown, viewer: unknown) =>
    new ProfessionalsController(service(found), {} as any, { resolve: async () => viewer } as any, {} as any);

  it("by id", async () => {
    expect([
      ["the service: no such id", await answerOf(() => service(null).findOne("x"))],
      ["the page: no such id", await answerOf(() => controller(null, { staff: false, tenantId: "t1" }).findOne({}, "x"))],
      ["the page: an inactive one, asked by anyone", await answerOf(() => controller(row, { staff: false, tenantId: "t1" }).findOne({}, "p1"))],
      ["the page: an inactive one, asked by the owner", await answerOf(() => controller(row, { staff: true, role: "owner", tenantId: "t1" }).findOne({}, "p1"))],
      ["the page: an inactive one, asked by a colleague", await answerOf(() => controller(row, { staff: true, role: "staff", userId: "u2", tenantId: "t1" }).findOne({}, "p1"))],
    ]).toMatchSnapshot();
  });
});
