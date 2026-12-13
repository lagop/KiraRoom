/**
 * What the salon's locations answer with, word by word: why a location
 * cannot be opened, reopened or closed, why the consolidated report is
 * refused, and why a professional cannot be assigned to, or booked at, a
 * location (the agenda, the booking pages and time off read those too).
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/location.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./location.dto";
import { ConsolidatedReportsController } from "./multi-location.controller";
import { MultiLocationService, locationLimitMessage } from "./multi-location.service";
import {
  LOCATION_NOT_FOUND,
  assertProfessionalsAt,
  professionalsAt,
  setProfessionalLocations,
} from "./professional-locations";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [undefined, null, "", "   ", "x".repeat(600) + " ñ!", -5, 0, 1.5, true, [], [{}], {}];

function collect(errors: ValidationError[], found: Set<string>): void {
  for (const e of errors) {
    for (const message of Object.values(e.constraints ?? {})) found.add(message);
    collect(e.children ?? [], found);
  }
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
const PLACE = "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const OTHER = "3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b";
const flags = (on: boolean): any => ({ isEnabled: async () => on });
const service = (db: any, on = true) => new MultiLocationService(db, flags(on));

describe("the sentences other files read by name", () => {
  it("say what they said", () => {
    expect({ LOCATION_NOT_FOUND }).toMatchSnapshot();
  });
});

describe("locations' forms, message by message", () => {
  it("opening and editing a location", () => {
    expect([messagesOf(dtos.CreateLocationDto), messagesOf(dtos.UpdateLocationDto)]).toMatchSnapshot();
  });
});

describe("the plan's limit on active locations", () => {
  it("one location paid for, several, none", () => {
    expect([0, 1, 2, 3, 10, 150].map((n) => [n, locationLimitMessage(n)])).toMatchSnapshot();
  });
});

describe("why opening, editing or closing a location is refused", () => {
  const open = { id: PLACE, name: "Centro", isActive: true };
  const closed = { ...open, isActive: false };
  const tenant = (maxLocations: number | null) => ({ maxLocations, plan: "empresa", timezone: "Europe/Madrid" });

  it("opening one", async () => {
    const create = { name: "Centro" } as any;
    expect([
      ["a plan without several locations", await answerOf(() => service(emptyDb(), false).create(T, create))],
      ["a salon that is not there", await answerOf(() => service(emptyDb()).create(T, create))],
      [
        "at the limit: one paid for",
        await answerOf(() => service(emptyDb({ tenant: { findUnique: tenant(1) }, location: { count: 1 } })).create(T, create)),
      ],
      [
        "at the limit: three paid for",
        await answerOf(() => service(emptyDb({ tenant: { findUnique: tenant(3) }, location: { count: 3 } })).create(T, create)),
      ],
      [
        "at the limit: nothing stored as paid for",
        await answerOf(() => service(emptyDb({ tenant: { findUnique: tenant(null) }, location: { count: 4 } })).create(T, create)),
      ],
      [
        "a name that leaves no address",
        await answerOf(() => service(emptyDb({ tenant: { findUnique: tenant(3) } })).create(T, { name: "¡¡¡!!!" } as any)),
      ],
      [
        "an address already taken",
        await answerOf(() =>
          service(emptyDb({ tenant: { findUnique: tenant(3) }, location: { count: 1, findUnique: open } })).create(T, {
            name: "Centro Ñandú",
          } as any),
        ),
      ],
      [
        "an address already taken, typed by hand",
        await answerOf(() =>
          service(emptyDb({ tenant: { findUnique: tenant(3) }, location: { count: 1, findUnique: open } })).create(T, {
            name: "Centro",
            slug: "Mi-Local",
          } as any),
        ),
      ],
    ]).toMatchSnapshot();
  });

  it("reading, editing, closing", async () => {
    const holding = (row: Row | null, active: number, max: number | null = 2) =>
      emptyDb({ location: { findFirst: row, count: active }, tenant: { findUnique: tenant(max) } });
    expect([
      ["read: not there", await answerOf(() => service(holding(null, 1)).get(T, "x"))],
      ["edit: not there", await answerOf(() => service(holding(null, 1)).update(T, "x", {} as any))],
      ["close: not there", await answerOf(() => service(holding(null, 1)).remove(T, "x"))],
      ["what closing affects: not there", await answerOf(() => service(holding(null, 1)).deactivationPreview(T, "x"))],
      ["its figures: not there", await answerOf(() => service(holding(null, 1)).getStats(T, "x"))],
      ["close: the only one open", await answerOf(() => service(holding(open, 1)).remove(T, PLACE))],
      ["switch off: the only one open", await answerOf(() => service(holding(open, 1)).update(T, PLACE, { isActive: false } as any))],
      ["reopen: at the limit", await answerOf(() => service(holding(closed, 2)).update(T, PLACE, { isActive: true } as any))],
      ["reopen: at the limit, one paid for", await answerOf(() => service(holding(closed, 1, 1)).update(T, PLACE, { isActive: true } as any))],
    ]).toMatchSnapshot();
  });

  it("the consolidated report", async () => {
    const controller = (db: any, on = true) => new ConsolidatedReportsController(service(db, on));
    const req = { user: { tenantId: T } };
    expect([
      ["a plan without it", await answerOf(() => service(emptyDb(), false).getConsolidated(T))],
      ["no location open", await answerOf(() => service(emptyDb()).getConsolidated(T, "this_month"))],
      ["a period that does not exist", await answerOf(() => controller(emptyDb()).consolidated(req, "siempre"))],
      ["a period with signs", await answerOf(() => controller(emptyDb()).consolidated(req, "{keys}"))],
      ["a period that exists, no location open", await answerOf(() => controller(emptyDb()).consolidated(req, "last_month"))],
    ]).toMatchSnapshot();
  });
});

describe("why a professional cannot be assigned to, or booked at, a location", () => {
  it("assigning locations", async () => {
    expect([
      [
        "a main location that is not in the list",
        await answerOf(() => setProfessionalLocations(emptyDb(), T, "p1", [PLACE], OTHER)),
      ],
      [
        "a location that is closed or another salon's",
        await answerOf(() => setProfessionalLocations(emptyDb({ location: { findMany: [{ id: PLACE }] } }), T, "p1", [PLACE, OTHER])),
      ],
      [
        "nothing wrong",
        await answerOf(() => setProfessionalLocations(emptyDb({ location: { findMany: [{ id: PLACE }] } }), T, "p1", [PLACE], PLACE)),
      ],
    ]).toMatchSnapshot();
  });

  it("booking at a location", async () => {
    const here = emptyDb({ location: { findFirst: { id: PLACE } }, professionalLocation: { findMany: [{ professionalId: "p1" }] } });
    expect([
      ["a location that is closed or another salon's", await answerOf(() => professionalsAt(emptyDb(), T, PLACE))],
      ["the same, when booking", await answerOf(() => assertProfessionalsAt(emptyDb(), T, PLACE, ["p1"]))],
      ["a professional who does not work there", await answerOf(() => assertProfessionalsAt(here, T, PLACE, ["p1", null, "p2"]))],
      ["nothing wrong", await answerOf(() => assertProfessionalsAt(here, T, PLACE, ["p1", undefined]))],
    ]).toMatchSnapshot();
  });
});
