/**
 * What time off and closures answer with, word by word: the messages of
 * their forms when something is typed wrong, the reasons a booking is refused
 * because someone is away or the salon is closed (the agenda, the public
 * booking page and the copilot read those too), and what recording, asking
 * for, answering or removing time off is refused with.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/timeoff.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * The notices and emails about a request stay in the code, but they are
 * built with the same words for a period ("del 24/12/2026 al 26/12/2026"),
 * so they are held here as well.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./dto/time-off.dto";
import {
  TimeOffBlock,
  TimeOffInput,
  periodLabel,
  requestSummary,
  timeOffInputProblem,
  timeOffProblem,
  timeOffReason,
} from "./time-off-rules";
import { EXPIRED_NOTE, TimeOffRequestsService } from "./time-off-requests.service";
import { TimeOffService } from "./time-off.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "no es una fecha",
  "2026-12-24",
  "10:00",
  "vacation",
  "closure",
  -5,
  0,
  1.5,
  1e12,
  true,
  [],
  [{}],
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
function said(err: unknown): unknown {
  const e = err as { getResponse?: () => unknown; message?: string };
  return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
}
async function answerOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
    return "nothing refused";
  } catch (err) {
    return said(err);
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
const OWNER = { id: "u-owner", tenantId: T, role: "owner" };
const STAFF = { id: "u-staff", tenantId: T, role: "staff" };
const PRO = "3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b";
const PLACE = "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const NOW = new Date("2026-12-13T10:00:00.000Z");
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

/** What was written to the panel's notifications, and to email. */
function outbox() {
  const notices: Row[] = [];
  const emails: Row[] = [];
  return {
    notices,
    emails,
    notifications: {
      create: async (n: Row) => {
        notices.push({ title: n.title, message: n.message });
      },
    } as any,
    email: {
      isConfigured: () => true,
      sendEmail: async (e: Row) => {
        emails.push({ subject: e.subject, html: e.html });
        return { success: true };
      },
    } as any,
  };
}

function timeOffService(db: any, notifications?: any, flags?: any): TimeOffService {
  const svc = new TimeOffService(db, notifications, flags);
  svc.clock = () => NOW;
  return svc;
}

function requestsService(db: any, out = outbox(), withEmail = true) {
  const timeOff = timeOffService(db);
  const svc = new TimeOffRequestsService(db, timeOff, out.notifications, withEmail ? out.email : undefined);
  svc.clock = () => NOW;
  return { svc, timeOff, out };
}

const VALID: TimeOffInput = { professionalId: PRO, kind: "vacation", startDate: "2026-12-24", endDate: "2026-12-26" };

/** Every way a block is refused before it is stored. */
const BAD_INPUTS: Array<[string, Partial<TimeOffInput>]> = [
  ["a kind that does not exist", { kind: "siesta" }],
  ["no professional and not a closure", { professionalId: null }],
  ["a closure with a professional", { kind: "closure" }],
  ["a professional's time off at one location", { locationId: PLACE }],
  ["a day that is not a date", { startDate: "mañana" }],
  ["a day that does not exist", { endDate: "2026-02-30" }],
  ["no dates at all", { startDate: undefined as never, endDate: undefined as never }],
  ["the end before the start", { endDate: "2026-12-23" }],
  ["longer than a year", { endDate: "2027-12-26" }],
  ["a start hour with no end", { startTime: "10:00" }],
  ["an end hour with no start", { endTime: "12:00" }],
  ["hours that are not hours", { startTime: "10h", endTime: "12h" }],
  ["the end hour before the start", { startTime: "12:00", endTime: "10:00" }],
  ["the same hour twice", { startTime: "10:00", endTime: "10:00" }],
  ["a note too long", { note: "x".repeat(201) }],
  ["nothing wrong", {}],
  ["nothing wrong: a closure of one location", { professionalId: null, kind: "closure", locationId: PLACE }],
  ["nothing wrong: a few hours", { startTime: "10:00", endTime: "12:00", note: "x".repeat(200) }],
];

beforeAll(() => {
  process.env.FRONTEND_URL = "https://panel.example/";
});

describe("time off forms, message by message", () => {
  const classes = Object.entries(dtos).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.length).toBeGreaterThanOrEqual(6);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }

  it("recording time off: the rules between its fields", () => {
    expect(
      BAD_INPUTS.map(([what, change]) => [what, messagesOf(dtos.CreateTimeOffDto, [{ ...VALID, ...change }])]),
    ).toMatchSnapshot();
  });

  it("asking for time off: the rules between its fields", () => {
    const own = { kind: "vacation", startDate: "2026-12-24", endDate: "2026-12-26" };
    expect(
      [
        ...BAD_INPUTS.filter(([, change]) => !("professionalId" in change)),
        ["sick leave", { kind: "sick_leave" }] as [string, Partial<TimeOffInput>],
      ].map(([what, change]) => [what, messagesOf(dtos.CreateTimeOffRequestDto, [{ ...own, ...change }])]),
    ).toMatchSnapshot();
  });

  it("an answer's note and a list's filter", () => {
    expect([
      messagesOf(dtos.DecideTimeOffDto, [{ note: "x".repeat(201) }, { note: "  vale  " }]),
      messagesOf(dtos.TimeOffRequestsQueryDto, [{ status: "caducada" }, { status: "approved" }]),
      messagesOf(dtos.TimeOffQueryDto, [{ from: "2026-12-01", to: "2026-12-31", professionalId: "ana" }]),
    ]).toMatchSnapshot();
  });
});

describe("why a block cannot be stored", () => {
  it("each rule, in the order it is checked", () => {
    expect(BAD_INPUTS.map(([what, change]) => [what, timeOffInputProblem({ ...VALID, ...change })])).toMatchSnapshot();
  });
});

describe("why a booking is refused: someone is away or the salon is closed", () => {
  const block = (over: Partial<TimeOffBlock>): TimeOffBlock => ({
    professionalId: PRO,
    kind: "vacation",
    startDate: "2026-12-24",
    endDate: "2026-12-24",
    ...over,
  });
  const HOURS = { startTime: "10:00", endTime: "12:30" };
  const KINDS = ["vacation", "day_off", "sick_leave", "other", "closure", "siesta"];

  it("a professional's time off, each kind, all day and a few hours", () => {
    expect(
      KINDS.flatMap((kind) => [
        [kind, "all day", timeOffReason(block({ kind }), "Ana López")],
        [kind, "all day, with a note", timeOffReason(block({ kind, note: "Médico" }), "Ana López")],
        [kind, "hours", timeOffReason(block({ kind, ...HOURS }), "Ana López")],
        [kind, "hours, with a note", timeOffReason(block({ kind, ...HOURS, note: "Médico" }), "Ana López")],
        [kind, "several days", timeOffReason(block({ kind, endDate: "2026-12-31" }), "Ana López")],
        [kind, "several days, hours", timeOffReason(block({ kind, endDate: "2026-12-31", ...HOURS }), "Ana López")],
      ]),
    ).toMatchSnapshot();
  });

  it("a professional with no name, and one with signs in it", () => {
    expect([
      timeOffReason(block({}), ""),
      timeOffReason(block({ kind: "day_off" }), "{name} & <b>Ana</b>"),
      timeOffReason(block({ kind: "other", ...HOURS }), "{from}"),
    ]).toMatchSnapshot();
  });

  it("a closure of the salon, with and without its note", () => {
    const closure = (over: Partial<TimeOffBlock>) => block({ professionalId: null, kind: "closure", ...over });
    expect([
      ["all day", timeOffReason(closure({}), "Ana López")],
      ["all day, with a note", timeOffReason(closure({ note: "Navidad" }), "Ana López")],
      ["all day, a note with spaces around", timeOffReason(closure({ note: "  Navidad  " }), "Ana López")],
      ["all day, a note of spaces", timeOffReason(closure({ note: "   " }), "Ana López")],
      ["all day, a note with signs", timeOffReason(closure({ note: "{note} (obras) & <b>" }), "Ana López")],
      ["all day, several days", timeOffReason(closure({ endDate: "2026-12-31", note: "Navidad" }), "Ana López")],
      ["hours", timeOffReason(closure({ ...HOURS }), "Ana López")],
      ["hours, with a note", timeOffReason(closure({ ...HOURS, note: "Formación" }), "Ana López")],
      ["hours, several days", timeOffReason(closure({ ...HOURS, endDate: "2026-12-31", note: "Inventario" }), "Ana López")],
      ["hours that cannot be read", timeOffReason(closure({ startTime: "xx", endTime: "yy" }), "Ana López")],
      ["an end before its start", timeOffReason(closure({ startTime: "12:00", endTime: "10:00" }), "Ana López")],
      ["one location's", timeOffReason(closure({ locationId: PLACE, note: "Obras" }), "Ana López")],
      ["another kind with no professional", timeOffReason(closure({ kind: "vacation" }), "Ana López")],
    ]).toMatchSnapshot();
  });

  it("a service asked for on a day with blocks", () => {
    const ask = (blocks: TimeOffBlock[], startMinutes: number, durationMinutes = 60, d = "2026-12-24") =>
      timeOffProblem({ blocks, day: d, professionalId: PRO, professionalName: "Ana López", startMinutes, durationMinutes });
    const morning = block({ kind: "other", ...HOURS });
    expect([
      ["nothing recorded", ask([], 600)],
      ["on vacation", ask([block({})], 600)],
      ["a day off", ask([block({ kind: "day_off" })], 600)],
      ["sick leave", ask([block({ kind: "sick_leave" })], 600)],
      ["inside the hours away", ask([morning], 630)],
      ["touching the hours away", ask([morning], 570)],
      ["before the hours away", ask([morning], 540)],
      ["after the hours away", ask([morning], 750)],
      ["no duration, inside", ask([morning], 600, 0)],
      ["another day", ask([block({})], 600, 60, "2026-12-25")],
      ["a colleague's", ask([block({ professionalId: "otra" })], 600)],
      ["still pending", ask([block({ status: "pending" })], 600)],
      ["rejected", ask([block({ status: "rejected" })], 600)],
      ["the salon closed and her on vacation", ask([block({}), block({ professionalId: null, kind: "closure", note: "Navidad" })], 600)],
      ["the salon closed a few hours", ask([block({ professionalId: null, kind: "closure", ...HOURS })], 600)],
      ["in a range of days", ask([block({ startDate: "2026-12-20", endDate: "2026-12-31" })], 600)],
    ]).toMatchSnapshot();
  });
});

describe("the days and hours of a block, as a sentence ends", () => {
  const SHAPES: Array<[string, Partial<TimeOffBlock>]> = [
    ["one day", {}],
    ["one day, hours", { startTime: "10:00", endTime: "12:00" }],
    ["several days", { endDate: "2026-12-26" }],
    ["several days, hours", { endDate: "2026-12-26", startTime: "09:00", endTime: "14:00" }],
    ["dates from the database", { startDate: day("2026-12-24"), endDate: day("2027-01-02") }],
    ["only a start hour", { startTime: "10:00" }],
  ];
  const of = (over: Partial<TimeOffBlock>): TimeOffBlock => ({
    professionalId: PRO,
    kind: "vacation",
    startDate: "2026-12-24",
    endDate: "2026-12-24",
    ...over,
  });

  it("the period", () => {
    expect(SHAPES.map(([what, over]) => [what, periodLabel(of(over))])).toMatchSnapshot();
  });

  it("what was asked for, each kind", () => {
    expect(
      ["vacation", "day_off", "sick_leave", "other", "closure", "siesta"].flatMap((kind) =>
        SHAPES.map(([what, over]) => [kind, what, requestSummary(of({ ...over, kind }))]),
      ),
    ).toMatchSnapshot();
  });
});

describe("why recording time off is refused", () => {
  const stored = (over: Row = {}): Row => ({
    id: "to-1",
    tenantId: T,
    professionalId: PRO,
    locationId: null,
    kind: "vacation",
    status: "approved",
    startDate: day("2026-12-24"),
    endDate: day("2026-12-26"),
    startTime: null,
    endTime: null,
    note: null,
    requestedById: null,
    professional: { firstName: "Ana", lastName: "López" },
    ...over,
  });
  const create = { professionalId: PRO, kind: "vacation", startDate: "2026-12-24", endDate: "2026-12-26" } as any;
  const found = { professional: { findFirst: { id: PRO } } };

  it("a list of too many days, or backwards", async () => {
    const svc = timeOffService(emptyDb());
    expect([
      await answerOf(() => svc.list(OWNER, { from: "2026-12-10", to: "2026-12-01" } as any)),
      await answerOf(() => svc.list(OWNER, { from: "2026-01-01", to: "2027-12-31" } as any)),
      await answerOf(() => svc.list(OWNER, { from: "2026-01-01", to: "ayer" } as any)),
      await answerOf(() => svc.list(OWNER, { from: "2026-12-01", to: "2026-12-31" } as any)),
    ]).toMatchSnapshot();
  });

  it("a block against the rules, a professional of another salon", async () => {
    const svc = timeOffService(emptyDb());
    expect([
      await answerOf(() => svc.create(OWNER, { ...create, endDate: "2026-12-01" })),
      await answerOf(() => svc.preview(OWNER, { ...create, kind: "closure" })),
      await answerOf(() => svc.create(OWNER, create)),
      await answerOf(() => svc.preview(OWNER, create)),
    ]).toMatchSnapshot();
  });

  it("a closure of one location", async () => {
    const closure = { kind: "closure", startDate: "2026-12-24", endDate: "2026-12-24", locationId: PLACE } as any;
    const flags = (on: boolean) => ({ isEnabled: async () => on });
    expect([
      await answerOf(() => timeOffService(emptyDb(), undefined, flags(false)).create(OWNER, closure)),
      await answerOf(() => timeOffService(emptyDb(), undefined, flags(true)).create(OWNER, closure)),
      await answerOf(() =>
        timeOffService(emptyDb({ timeOff: { findFirst: stored({ professionalId: null, kind: "closure" }) } }), undefined, flags(false)).update(
          OWNER,
          "to-1",
          { locationId: PLACE } as any,
        ),
      ),
    ]).toMatchSnapshot();
  });

  it("time off on top of other time off, or of a request", async () => {
    const clash = (over: Row) => emptyDb({ ...found, timeOff: { findMany: [stored(over)] } });
    const cases: Array<[string, Row]> = [
      ["approved", {}],
      ["approved, a few hours", { endDate: day("2026-12-24"), startTime: "10:00", endTime: "12:00" }],
      ["approved, nobody's name", { professional: { firstName: null, lastName: null } }],
      ["pending", { status: "pending" }],
      ["pending, one day", { status: "pending", endDate: day("2026-12-24") }],
      ["pending, hours over several days", { status: "pending", startTime: "09:00", endTime: "14:00" }],
      ["pending, nobody's name", { status: "pending", professional: null }],
    ];
    const out: unknown[] = [];
    for (const [what, over] of cases) {
      const svc = timeOffService(clash(over));
      out.push([what, "the salon records it", await answerOf(() => svc.create(OWNER, create))]);
      out.push([what, "the professional asks", await answerOf(() => svc.assertNoOverlap(T, create, { own: true }))]);
    }
    expect(out).toMatchSnapshot();
  });

  it("an edit or a removal", async () => {
    const holding = (row: Row | null, more: Row = {}) => emptyDb({ timeOff: { findFirst: row, ...more } });
    expect([
      ["edit: not there", await answerOf(() => timeOffService(holding(null)).update(OWNER, "x", {} as any))],
      ["preview of an edit: not there", await answerOf(() => timeOffService(holding(null)).previewUpdate(OWNER, "x", {} as any))],
      ["edit: against the rules", await answerOf(() => timeOffService(holding(stored())).update(OWNER, "to-1", { endDate: "2026-12-01" } as any))],
      ["edit: hours left half", await answerOf(() => timeOffService(holding(stored())).update(OWNER, "to-1", { startTime: "10:00" } as any))],
      [
        "edit: on top of another",
        await answerOf(() =>
          timeOffService(holding(stored(), { findMany: [stored({ id: "to-2" })] })).update(OWNER, "to-1", { endDate: "2026-12-27" } as any),
        ),
      ],
      ["remove: not there", await answerOf(() => timeOffService(holding(null)).remove(OWNER, "x"))],
      ["remove: a request still pending", await answerOf(() => timeOffService(holding(stored({ status: "pending" }))).remove(OWNER, "to-1"))],
      ["remove: gone meanwhile", await answerOf(() => timeOffService(holding(stored())).remove(OWNER, "to-1"))],
    ]).toMatchSnapshot();
  });

  it("the professional is told when the salon changes or removes what they asked for", async () => {
    const asked = stored({ requestedById: STAFF.id });
    const cases: Array<[string, Row, Row]> = [
      ["moved a day", asked, { ...asked, endDate: day("2026-12-27") }],
      ["now a few hours of one day", asked, { ...asked, kind: "other", endDate: day("2026-12-24"), startTime: "10:00", endTime: "12:00" }],
      ["a day off, now vacation", { ...asked, kind: "day_off", endDate: day("2026-12-24") }, asked],
    ];
    const told: unknown[] = [];
    for (const [what, before, after] of cases) {
      const out = outbox();
      const svc = timeOffService(emptyDb({ timeOff: { findFirst: before, update: after } }), out.notifications);
      await svc.update(OWNER, "to-1", { endDate: "2026-12-27" } as any);
      told.push([what, out.notices]);
    }
    for (const row of [asked, { ...asked, kind: "sick_leave", startTime: "09:00", endTime: "14:00" }]) {
      const out = outbox();
      const svc = timeOffService(emptyDb({ timeOff: { findFirst: row, deleteMany: { count: 1 } } }), out.notifications);
      await svc.remove(OWNER, "to-1");
      told.push(["removed", out.notices]);
    }
    expect(told).toMatchSnapshot();
  });
});

describe("why a request for time off is refused, and what is said about it", () => {
  const me = { id: PRO, firstName: "Ana", lastName: "López" };
  const ask = { kind: "vacation", startDate: "2026-12-24", endDate: "2026-12-26" } as any;
  const request = (over: Row = {}): Row => ({
    id: "to-1",
    tenantId: T,
    professionalId: PRO,
    kind: "vacation",
    status: "pending",
    startDate: day("2026-12-24"),
    endDate: day("2026-12-26"),
    startTime: null,
    endTime: null,
    note: null,
    requestedById: STAFF.id,
    decisionNote: null,
    professional: { firstName: "Ana", lastName: "López" },
    ...over,
  });

  it("asking", async () => {
    const mine = { professional: { findFirst: me } };
    expect([
      ["an account with no professional", await answerOf(() => requestsService(emptyDb()).svc.create(STAFF, ask))],
      ["the same, in the preview", await answerOf(() => requestsService(emptyDb()).svc.preview(STAFF, ask))],
      ["sick leave", await answerOf(() => requestsService(emptyDb(mine)).svc.create(STAFF, { ...ask, kind: "sick_leave" }))],
      ["a closure", await answerOf(() => requestsService(emptyDb(mine)).svc.create(STAFF, { ...ask, kind: "closure" }))],
      ["against the rules", await answerOf(() => requestsService(emptyDb(mine)).svc.create(STAFF, { ...ask, endDate: "2026-12-23" }))],
      [
        "days already gone",
        await answerOf(() => requestsService(emptyDb(mine)).svc.create(STAFF, { ...ask, startDate: "2026-12-01", endDate: "2026-12-02" })),
      ],
      [
        "on top of a request of their own",
        await answerOf(() => requestsService(emptyDb({ ...mine, timeOff: { findMany: [request()] } })).svc.create(STAFF, ask)),
      ],
      [
        "on top of approved time off",
        await answerOf(() =>
          requestsService(
            emptyDb({ ...mine, timeOff: { findMany: [request({ status: "approved", startTime: "10:00", endTime: "12:00" })] } }),
          ).svc.preview(STAFF, ask),
        ),
      ],
    ]).toMatchSnapshot();
  });

  it("withdrawing or answering one that is not there, or already answered", async () => {
    const holding = (row: Row | null) => emptyDb({ timeOff: { findFirst: row } });
    const answered = request({ status: "approved" });
    expect([
      ["withdraw: not there", await answerOf(() => requestsService(holding(null)).svc.cancel(STAFF, "x"))],
      ["withdraw: answered", await answerOf(() => requestsService(holding(answered)).svc.cancel(STAFF, "to-1"))],
      ["preview of approving: not there", await answerOf(() => requestsService(holding(null)).svc.previewApprove(OWNER, "x"))],
      ["preview of approving: answered", await answerOf(() => requestsService(holding(answered)).svc.previewApprove(OWNER, "to-1"))],
      ["approve: not there", await answerOf(() => requestsService(holding(null)).svc.approve(OWNER, "x"))],
      ["approve: answered", await answerOf(() => requestsService(holding(answered)).svc.approve(OWNER, "to-1"))],
      ["reject: not there", await answerOf(() => requestsService(holding(null)).svc.reject(OWNER, "x"))],
      ["reject: answered", await answerOf(() => requestsService(holding(answered)).svc.reject(OWNER, "to-1"))],
      [
        "approve: on top of their other time off",
        await answerOf(() =>
          requestsService(emptyDb({ timeOff: { findFirst: request(), findMany: [request({ id: "to-2", status: "approved" })] } })).svc.approve(
            OWNER,
            "to-1",
          ),
        ),
      ],
    ]).toMatchSnapshot();
  });

  it("whoever runs the salon is told of a request", async () => {
    const managers = [
      { id: "u-owner", email: "duena@salon.example", firstName: "Marta <b>" },
      { id: "u-admin", email: "admin@salon.example", firstName: null },
      { id: STAFF.id, email: "yo@salon.example", firstName: "Ana" },
    ];
    const told: unknown[] = [];
    const cases: Array<[string, Row | null, Row, number]> = [
      ["vacation, nothing booked", me, request(), 0],
      ["a day off, one appointment", me, request({ kind: "day_off", endDate: day("2026-12-24") }), 1],
      ["a few hours, several appointments", me, request({ kind: "other", endDate: day("2026-12-24"), startTime: "10:00", endTime: "12:00" }), 3],
      ["a professional with no name", { id: PRO, firstName: null, lastName: null }, request(), 2],
    ];
    for (const [what, pro, row, clashes] of cases) {
      const { svc, timeOff, out } = requestsService(
        emptyDb({ professional: { findFirst: pro }, timeOff: { create: row }, user: { findMany: managers } }),
      );
      jest.spyOn(timeOff, "conflicts").mockResolvedValue(Array.from({ length: clashes }, () => ({})) as any);
      await svc.create(STAFF, ask);
      told.push([what, out.notices, out.emails]);
    }
    expect(told).toMatchSnapshot();
  });

  it("the professional is told the answer", async () => {
    const requester = { email: "ana@salon.example", firstName: "Ana & Co" };
    const told: unknown[] = [];
    const cases: Array<[string, "approve" | "reject", Row]> = [
      ["approved", "approve", request({ status: "approved" })],
      ["approved, with a note", "approve", request({ status: "approved", decisionNote: "Disfruta <3" })],
      ["rejected", "reject", request({ status: "rejected", kind: "day_off", endDate: day("2026-12-24") })],
      [
        "rejected, with a reason",
        "reject",
        request({ status: "rejected", kind: "other", startTime: "09:00", endTime: "14:00", decisionNote: "Esa semana estamos completas" }),
      ],
    ];
    for (const [what, verb, row] of cases) {
      const { svc, out } = requestsService(
        emptyDb({ timeOff: { findFirst: row, updateMany: { count: 1 } }, user: { findFirst: requester } }),
      );
      await svc[verb](OWNER, "to-1", { note: row.decisionNote });
      told.push([what, out.notices, out.emails]);
    }
    const noName = requestsService(
      emptyDb({ timeOff: { findFirst: request({ status: "approved" }), updateMany: { count: 1 } }, user: { findFirst: { email: "x@salon.example", firstName: null } } }),
    );
    await noName.svc.approve(OWNER, "to-1");
    told.push(["approved, a requester with no name", noName.out.notices, noName.out.emails]);
    expect(told).toMatchSnapshot();
  });

  it("a request nobody answered expires", async () => {
    const stale = [
      request({ startDate: day("2026-12-01"), endDate: day("2026-12-02"), tenant: { timezone: "Europe/Madrid" } }),
      request({ id: "to-2", kind: "day_off", startDate: day("2026-12-10"), endDate: day("2026-12-10"), startTime: "16:00", endTime: "20:00", tenant: null }),
      // Not gone yet in its salon.
      request({ id: "to-3", startDate: day("2026-12-13"), endDate: day("2026-12-13"), tenant: { timezone: "Europe/Madrid" } }),
    ];
    const { svc, out } = requestsService(
      emptyDb({ timeOff: { findMany: stale, updateMany: { count: 1 } }, user: { findFirst: { email: "ana@salon.example", firstName: "Ana" } } }),
    );
    expect(await svc.expireStale()).toBe(2);
    expect([EXPIRED_NOTE, out.notices, out.emails]).toMatchSnapshot();
  });
});
