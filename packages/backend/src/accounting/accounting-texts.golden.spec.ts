/**
 * What the accounting page answers with, word by word: the messages of its
 * forms when something is typed wrong, what connecting Holded is refused
 * with, what "Enviar pendientes" says without a connection, and what the
 * invoice book (libro de facturas emitidas) refuses a period with.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/accounting.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * What a sync or a cancellation leaves written on the invoice and in the sync
 * log is stored in the database and stays in the code; the three most common
 * ones are held here as well, since they are built next to the moved ones.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./dto/accounting.dto";
import { AccountingService } from "./accounting.service";
import { InvoiceBookService } from "./invoice-book.service";
import { HoldedApiError } from "./providers/holded.client";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "con espacios dentro",
  "corta",
  "no es una fecha",
  "2026-12-24",
  "csv",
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
 * every write does nothing. `over` says what a table answers instead.
 */
function emptyDb(over: Record<string, Row> = {}): any {
  return new Proxy(
    {},
    {
      get(_target, table: string) {
        if (table === "then") return undefined;
        return new Proxy(
          {},
          {
            get(_t, method: string) {
              const own = over[table]?.[method];
              if (typeof own === "function") return async (...args: unknown[]) => own(...args);
              if (own !== undefined) return async () => own;
              return async () =>
                method === "findMany" ? [] : method === "count" ? 0 : method.startsWith("find") ? null : {};
            },
          },
        );
      },
    },
  );
}

const T = "t1";
const encryption = {
  encrypt: (v: string) => `enc(${v})`,
  decrypt: (v: string) => v,
} as any;

/** A Holded whose key check fails the way `error` says. */
function holdedRefusing(error: Error): any {
  return {
    verifyKey: async () => {
      throw error;
    },
  };
}

describe("accounting: what its forms answer with", () => {
  it.each(Object.entries(dtos).filter(([, v]) => typeof v === "function"))("%s", (_name, cls) => {
    expect(messagesOf(cls as new () => object)).toMatchSnapshot();
  });
});

describe("accounting: what connecting Holded is refused with", () => {
  const connect = (error: Error) =>
    answerOf(() =>
      new AccountingService(emptyDb(), encryption, holdedRefusing(error)).connectHolded(T, "clave-" + "a".repeat(12)),
    );

  it("a key Holded does not know, one without permissions, Holded down, anything else", async () => {
    expect({
      unknownKey: await connect(new HoldedApiError(401, "Unauthorized")),
      missingPermissions: await connect(new HoldedApiError(403, "Forbidden")),
      holdedDown: await connect(new HoldedApiError(503, "Service Unavailable")),
      holdedUnreachable: await connect(new HoldedApiError(0, "timeout")),
      tooManyRequests: await connect(new HoldedApiError(429, "Too Many Requests", 30)),
      refusedOtherwise: await connect(new HoldedApiError(400, "Bad request")),
      anythingElse: await connect(new Error("algo salió mal")),
    }).toMatchSnapshot();
  });
});

describe("accounting: sending invoices to Holded", () => {
  it("'Enviar pendientes' without Holded connected", async () => {
    const svc = new AccountingService(emptyDb(), encryption, {} as any);
    expect(await answerOf(() => svc.pushPending(T))).toMatchSnapshot();
    expect(await answerOf(() => svc.pushPending(T, "2026-01-01"))).toMatchSnapshot();
  });

  it("what a sync leaves on the invoice (stored, stays in the code)", async () => {
    jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const invoice = (over: Row = {}) => ({
      id: "inv-1",
      tenantId: T,
      status: "issued",
      series: "A",
      number: 12,
      totalCents: 1210,
      accountingExternalId: null,
      issueDate: new Date("2026-12-01T00:00:00.000Z"),
      currency: "EUR",
      recipientName: "Clienta",
      recipientTaxId: null,
      notes: null,
      lines: [],
      tenant: { accountingSettings: {}, fiscalSettings: {} },
      ...over,
    });
    const conn = { id: "c1", tenantId: T, provider: "holded", isActive: true, encryptedAccessToken: "k" };
    const sync = (inv: Row, pushError?: Error, enc: any = encryption) =>
      new AccountingService(
        emptyDb({ invoice: { findFirst: inv }, accountingConnection: { findUnique: conn } }),
        enc,
        {
          pushInvoice: async () => {
            throw pushError;
          },
        } as any,
      ).syncInvoice("inv-1", { trigger: "manual", tenantId: T });

    expect({
      corrective: await sync(invoice({ series: "R" })),
      keyUnreadable: await sync(invoice(), undefined, {
        decrypt: () => {
          throw new Error("bad key");
        },
      }),
      keyRevoked: await sync(invoice(), new HoldedApiError(401, "Unauthorized")),
      permissionMissing: await sync(invoice(), new HoldedApiError(403, "invoices:write")),
      holdedDown: await sync(invoice(), new HoldedApiError(503, "Service Unavailable")),
      holdedUnreachable: await sync(invoice(), new HoldedApiError(0, "timeout")),
      refused: await sync(invoice(), new HoldedApiError(400, "contact missing")),
      ourOwn: await sync(invoice(), new Error("database gone")),
    }).toMatchSnapshot();
  });
});

describe("accounting: what the invoice book refuses a period with", () => {
  const book = new InvoiceBookService(emptyDb());
  const build = (from: string, to: string) => answerOf(() => book.build(T, from, to, "csv"));

  it("days that are not days, an end before the start, more than a year", async () => {
    expect({
      notADay: await build("2026-02-30", "2026-03-01"),
      notADayEither: await build("2026-01-01", "ayer"),
      endBeforeStart: await build("2026-03-01", "2026-01-01"),
      overAYear: await build("2025-01-01", "2026-06-01"),
    }).toMatchSnapshot();
  });
});
