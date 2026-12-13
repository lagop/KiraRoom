/**
 * What commissions answer with, word by word: the messages of their forms
 * (paying, the settings, the dates of a report) when something is typed
 * wrong, and the reasons a summary, a payout, undoing a payout, a report or
 * a statement is refused.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/commission.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./dto/commission.dto";
import { CommissionsService } from "./commissions.service";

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
  "net",
  -5,
  0,
  1.005,
  50,
  150,
  1000,
  1e12,
  true,
  [],
  [{}],
  Array.from({ length: 1001 }, () => "x"),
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
 * value, or a function of the query); a raw query finds nothing.
 */
function emptyDb(over: Record<string, Row> = {}): any {
  const db: any = new Proxy(
    {},
    {
      get(_target, table: string) {
        if (table === "then") return undefined;
        if (table === "$transaction") return async (fn: (tx: unknown) => unknown) => fn(db);
        if (table.startsWith("$")) return async () => [];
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
const PRO = "3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b";
const NOW = new Date("2026-12-13T10:00:00.000Z");
const PROFESSIONAL: Row = {
  id: PRO,
  tenantId: T,
  firstName: "Ana",
  lastName: "López",
  isActive: true,
  commissionRate: 30,
  productCommissionRate: null,
};
const withPro = (over: Record<string, Row> = {}) => emptyDb({ professional: { findFirst: PROFESSIONAL }, ...over });

describe("commission forms, message by message", () => {
  const classes = Object.entries(dtos).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.length).toBeGreaterThanOrEqual(5);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }

  it("the days of a summary and of a report", () => {
    expect([
      ["pay up to: not a day", messagesOf(dtos.CommissionSummaryQueryDto, [{ upTo: "24/12/2026" }])],
      ["pay up to: a day", messagesOf(dtos.CommissionSummaryQueryDto, [{ upTo: "2026-12-24" }])],
      ["a report with no start", messagesOf(dtos.CommissionPeriodQueryDto, [{ startDate: "ayer", endDate: "2026-12-31" }])],
      ["a report with no end", messagesOf(dtos.CommissionPeriodQueryDto, [{ startDate: "2026-12-01", endDate: "hoy" }])],
      ["a report", messagesOf(dtos.CommissionPeriodQueryDto, [{ startDate: "2026-12-01", endDate: "2026-12-31" }])],
    ]).toMatchSnapshot();
  });
});

describe("why a summary or a payout is refused", () => {
  it("a professional of another salon, a day that is no day", async () => {
    const none = new CommissionsService(emptyDb());
    const own = new CommissionsService(withPro());
    expect([
      ["her summary", await answerOf(() => none.getCommissionSummary(T, PRO, NOW))],
      ["paying her", await answerOf(() => none.payCommission(T, PRO, {} as any, NOW))],
      ["her statement", await answerOf(() => none.getStatement(T, PRO, "2026-12-01", "2026-12-31"))],
      ["pay up to: not a day", await answerOf(() => own.getCommissionSummary(T, PRO, NOW, "24/12/2026"))],
      ["pay up to: a day that does not exist", await answerOf(() => own.getCommissionSummary(T, PRO, NOW, "2026-02-30"))],
    ]).toMatchSnapshot();
  });

  it("what is pending changed since the dialog showed it", async () => {
    const adjustment = (amount: number): Row => ({
      commissionAdjustment: {
        findMany: [{ id: "adj-1", createdAt: NOW, refundId: "rf-1", appointmentId: null, posSaleLineId: null, amount, settled: false }],
        updateMany: { count: 0 },
      },
    });
    expect([
      [
        "nothing pending now",
        await answerOf(() => new CommissionsService(withPro()).payCommission(T, PRO, { expectedAmount: 4550 } as any, NOW)),
      ],
      [
        "a refund adjustment since",
        await answerOf(() =>
          new CommissionsService(withPro(adjustment(-1234.5))).payCommission(T, PRO, { expectedAmount: 0 } as any, NOW),
        ),
      ],
      [
        "thousands pending now",
        await answerOf(() =>
          new CommissionsService(withPro(adjustment(123456))).payCommission(T, PRO, { expectedAmount: 10 } as any, NOW),
        ),
      ],
      [
        "an item paid by someone else meanwhile",
        await answerOf(() => new CommissionsService(withPro(adjustment(-1250))).payCommission(T, PRO, {} as any, NOW)),
      ],
      ["nothing pending, nothing expected", await answerOf(() => new CommissionsService(withPro()).payCommission(T, PRO, {} as any, NOW))],
    ]).toMatchSnapshot();
  });

  it("undoing a payout", async () => {
    const payout: Row = { id: "po-1", tenantId: T, professionalId: PRO, undoneAt: null, items: {}, amountCents: 4550, itemCount: 2 };
    /** Found before the transaction, gone inside it. */
    const firstReadOnly = () => {
      let reads = 0;
      return () => (reads++ === 0 ? payout : null);
    };
    const undo = (over: Row) => answerOf(() => new CommissionsService(emptyDb({ commissionPayout: over })).undoPayout(T, "po-1"));
    expect([
      ["not this salon's", await answerOf(() => new CommissionsService(emptyDb()).undoPayout(T, "po-9"))],
      ["undone already", await undo({ findFirst: { ...payout, undoneAt: NOW } })],
      ["gone meanwhile", await undo({ findFirst: firstReadOnly() })],
      ["not her latest", await undo({ findFirst: (q: Row) => (q.orderBy ? { id: "po-2" } : payout) })],
    ]).toMatchSnapshot();
  });
});

describe("why a report or a statement is refused", () => {
  it("days that are no days", async () => {
    const svc = new CommissionsService(withPro());
    expect([
      ["a report with no start", await answerOf(() => svc.getPayrollReport(T, "ayer", "2026-12-31"))],
      ["a report with no end", await answerOf(() => svc.getPayrollReport(T, "2026-12-01", "hoy"))],
      ["its CSV", await answerOf(() => svc.getPayrollCsv(T, "", ""))],
      ["a statement", await answerOf(() => svc.getStatement(T, PRO, "2026-12-01", "31/12/2026"))],
    ]).toMatchSnapshot();
  });
});
