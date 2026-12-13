/**
 * What the exports answer with, word by word: the messages of their query
 * forms when a date or a location is typed wrong, what a date range is
 * refused with, and what a salon whose plan has no per-location reports reads
 * when it asks for one location's file.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/export.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * The files themselves (column headers, cell values) stay in the code.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import { AppointmentsExportQueryDto, ExportsController, PaymentsExportQueryDto } from "./exports.controller";
import { appointmentDayFilter } from "./exports.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "no es una fecha",
  "2026-12-24",
  "24/12/2026",
  -5,
  0,
  1.5,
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
function said(err: unknown): unknown {
  const e = err as { getResponse?: () => unknown; message?: string };
  return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
}
async function answerOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
    return "nothing refused";
  } catch (err) {
    return said(err);
  }
}

const PLACE = "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const REQ = { user: { tenantId: "t1" } };

describe("exports: what their query forms answer with", () => {
  it("appointments", () => {
    expect(messagesOf(AppointmentsExportQueryDto)).toMatchSnapshot();
  });
  it("payments", () => {
    expect(messagesOf(PaymentsExportQueryDto)).toMatchSnapshot();
  });
});

describe("exports: what a date range is refused with", () => {
  it("a day that is not one, from after to", async () => {
    expect({
      notADayFrom: await answerOf(() => appointmentDayFilter("2026-02-30", undefined)),
      notADayTo: await answerOf(() => appointmentDayFilter(undefined, "2026-13-01")),
      fromAfterTo: await answerOf(() => appointmentDayFilter("2026-03-02", "2026-03-01")),
    }).toMatchSnapshot();
  });
});

describe("exports: one location's file", () => {
  /** A controller whose salon may (or may not) filter by location; no file is ever started. */
  const controller = (hasLocationFilter: boolean) =>
    new ExportsController(
      {
        stream: async () => "file started",
      } as any,
      {
        locationScope: async () => ({ locationId: PLACE, professionalIds: [] }),
      } as any,
      { hasLocationFilter: async () => hasLocationFilter } as any,
    );

  it("a plan without per-location reports, a location id that is not one", async () => {
    const res = {} as any;
    expect({
      appointmentsOnAnotherPlan: await answerOf(() =>
        controller(false).appointmentsCsv(REQ, res, { locationId: PLACE }),
      ),
      paymentsOnAnotherPlan: await answerOf(() =>
        controller(false).paymentsXlsx(REQ, res, { locationId: PLACE } as PaymentsExportQueryDto),
      ),
      malformedLocation: await answerOf(() =>
        controller(true).appointmentsXlsx(REQ, res, { locationId: "centro" }),
      ),
    }).toMatchSnapshot();
  });
});
