/**
 * What the client file answers with, word by word: why a client cannot be
 * created or changed, the list's and the filter's parameters, "not found",
 * and why her data cannot be erased yet.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/clientfile.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * What stays in the code is held here too where it is cheap: the placeholders
 * written over an erased client and the note at the top of her data export.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./dto";
import { ANONYMIZED_NAME } from "./client-anonymize";
import { ClientGdprService } from "./client-gdpr.service";
import { parseClientListQuery } from "./client-search";
import {
  CLIENT_EMAIL_TAKEN,
  buildClientCreateData,
  buildClientUpdateData,
  normalizeClientTaxId,
  rethrowClientWriteError,
} from "./client-write";
import { ClientsController } from "./clients.controller";
import { ClientsService, STAFF_MAY_NOT_CHANGE } from "./clients.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "no es un email",
  "2026-12-24",
  "active",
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
const CLIENT = "11111111-1111-4111-8111-111111111111";
const OWNER = { id: "u-owner", tenantId: T, role: "owner" };
const STAFF = { id: "u-staff", tenantId: T, role: "staff" };

describe("the sentences other files read by name", () => {
  it("say what they said", () => {
    expect({ CLIENT_EMAIL_TAKEN, STAFF_MAY_NOT_CHANGE, ANONYMIZED_NAME }).toMatchSnapshot();
  });
});

describe("the client forms, message by message", () => {
  const classes = Object.entries(dtos).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.map(([name]) => name).sort()).toEqual(["CreateClientDto", "UpdateClientDto"]);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }
});

describe("why a client cannot be written", () => {
  const ana = { firstName: "Ana", lastName: "López" };

  it("her name and her tax id", async () => {
    expect([
      ["no name at all", await answerOf(() => buildClientCreateData(T, {} as any))],
      ["no last name", await answerOf(() => buildClientCreateData(T, { firstName: "Ana" } as any))],
      ["a name of spaces", await answerOf(() => buildClientCreateData(T, { firstName: "  ", lastName: "López" } as any))],
      ["a tax id that is not one", await answerOf(() => buildClientCreateData(T, { ...ana, taxId: "123" } as any))],
      ["a NIF with the wrong letter", await answerOf(() => buildClientCreateData(T, { ...ana, taxId: "12345678A", taxIdType: "nif" } as any))],
      ["a CIF that is not one", await answerOf(() => normalizeClientTaxId("B1234567", "cif"))],
      ["a NIE that is not one", await answerOf(() => normalizeClientTaxId("X123", "nie"))],
      ["a tax id with signs", await answerOf(() => normalizeClientTaxId("{error} <b>", null))],
      [
        "an edit: the type changed to NIF over a passport number",
        await answerOf(() => buildClientUpdateData({ taxIdType: "nif" } as any, { taxId: "PASS-1", taxIdType: "passport" as any })),
      ],
      ["an edit: a tax id that is not one", await answerOf(() => buildClientUpdateData({ taxId: "nada" } as any, { taxId: null, taxIdType: null }))],
      ["nothing wrong: a passport", await answerOf(() => normalizeClientTaxId(" ab123 ", "passport"))],
      ["nothing wrong: a NIF", await answerOf(() => normalizeClientTaxId("12345678z", "nif"))],
      ["nothing wrong", await answerOf(() => buildClientCreateData(T, ana as any))],
    ]).toMatchSnapshot();
  });

  it("an email another client of the salon has", async () => {
    const taken = { client: { create: () => Promise.reject({ code: "P2002" }), update: () => Promise.reject({ code: "P2002" }) } };
    const stored = { email: "ana@salon.example", status: "active", taxId: null, taxIdType: null };
    expect([
      ["as it is rethrown", await answerOf(() => rethrowClientWriteError({ code: "P2002" }))],
      ["another failure is not hers to read", await answerOf(() => rethrowClientWriteError(new Error("connection lost")))],
      ["on create", await answerOf(() => new ClientsService(emptyDb(taken)).create(T, { ...ana, email: "ana@salon.example" } as any))],
      [
        "on update",
        await answerOf(() =>
          new ClientsService(emptyDb({ client: { ...taken.client, findFirst: stored } })).update(T, CLIENT, { email: "otra@salon.example" } as any),
        ),
      ],
    ]).toMatchSnapshot();
  });

  it("a client that is not there, and what staff may not change", async () => {
    const stored = { email: "ana@salon.example", status: "active", taxId: null, taxIdType: null };
    const holding = (row: Row | null) => new ClientsService(emptyDb({ client: { findFirst: row } }));
    const mine = { professionalId: "p1" };
    expect([
      ["read: not there", await answerOf(() => holding(null).findOne(T, CLIENT))],
      ["edit: not there", await answerOf(() => holding(null).update(T, CLIENT, {} as any))],
      ["staff changes her email", await answerOf(() => holding(stored).update(T, CLIENT, { email: "otra@salon.example" } as any, mine))],
      ["staff changes her status", await answerOf(() => holding(stored).update(T, CLIENT, { status: "blocked" } as any, mine))],
      ["staff sends back what is stored", await answerOf(() => holding(stored).update(T, CLIENT, { email: " ANA@salon.example ", status: "active" } as any, mine))],
    ]).toMatchSnapshot();
  });

  it("a team account with no professional of its own", async () => {
    const controller = new ClientsController(new ClientsService(emptyDb()), { getProfessionalByUserId: async () => null } as any);
    expect([
      ["opens a client", await answerOf(() => controller.findOne(STAFF, CLIENT))],
      ["edits a client", await answerOf(() => controller.update(STAFF, CLIENT, {} as any))],
      ["the owner opens one that is not there", await answerOf(() => controller.findOne(OWNER, CLIENT))],
    ]).toMatchSnapshot();
  });
});

describe("the client list and the campaign filter: parameters that are refused", () => {
  it("the list's page, size and status", async () => {
    expect([
      ["page 0", await answerOf(() => parseClientListQuery({ page: "0" }))],
      ["page: a word", await answerOf(() => parseClientListQuery({ page: "dos" }))],
      ["page: a fraction", await answerOf(() => parseClientListQuery({ page: "1.5" }))],
      ["pageSize: negative", await answerOf(() => parseClientListQuery({ page: "1", pageSize: "-10" }))],
      ["pageSize: a word", await answerOf(() => parseClientListQuery({ page: "1", pageSize: "todas" }))],
      ["a status that does not exist", await answerOf(() => parseClientListQuery({ page: "1", status: "vip" }))],
      ["nothing wrong", await answerOf(() => parseClientListQuery({ page: "2", pageSize: "50", status: "blocked", q: "ana" }))],
    ]).toMatchSnapshot();
  });

  it("the filter's ages", async () => {
    const svc = new ClientsService(emptyDb());
    const filter = (f: Row) => answerOf(() => svc.findAllWithFilters(T, f as any));
    expect([
      ["a minimum age below 0", await filter({ minAge: -1 })],
      ["a minimum age above 120", await filter({ minAge: 121 })],
      ["a maximum age below 0", await filter({ maxAge: -1 })],
      ["a maximum age above 120", await filter({ maxAge: 200 })],
      ["the minimum above the maximum", await filter({ minAge: 50, maxAge: 30 })],
      ["both out of range", await filter({ minAge: 130, maxAge: 140 })],
      ["nothing wrong", await filter({ minAge: 18, maxAge: 65 })],
    ]).toMatchSnapshot();
  });
});

describe("her data: the export and the erasure", () => {
  const gdpr = (over: Record<string, Row> = {}) => new ClientGdprService(emptyDb(over), { record: async () => undefined } as any);
  const her = { id: CLIENT, tenantId: T, firstName: "Ana", lastName: "López", email: "ana@salon.example", passwordHash: null };

  it("a client that is not there", async () => {
    expect([
      ["export", await answerOf(() => gdpr().export(T, CLIENT, OWNER as any))],
      ["erase", await answerOf(() => gdpr().anonymize(T, CLIENT, OWNER as any))],
    ]).toMatchSnapshot();
  });

  it("erasing a client with appointments still to come", async () => {
    const withUpcoming = (n: number) => gdpr({ client: { findFirst: her }, appointment: { count: n } });
    expect([
      ["one", await answerOf(() => withUpcoming(1).anonymize(T, CLIENT, OWNER as any))],
      ["two", await answerOf(() => withUpcoming(2).anonymize(T, CLIENT, OWNER as any))],
      ["many", await answerOf(() => withUpcoming(14).anonymize(T, CLIENT, OWNER as any))],
    ]).toMatchSnapshot();
  });

  it("the note at the top of her export", async () => {
    const out = (await gdpr({ client: { findFirst: her } }).export(T, CLIENT, OWNER as any)) as any;
    const document = out?.document ?? out;
    expect({ format: document.format, about: document.about }).toMatchSnapshot();
  });
});
