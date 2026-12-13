/**
 * What the service forms answer with, word by word: the messages a salon
 * reads when it creates or edits a service and something is typed wrong (a
 * duration of 2 minutes, a negative price, a deposit of 500 %).
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/service.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * What a service's online-payment settings are refused with lives in
 * payment.es.json (payments/online-payment-policy.ts) and is held by the
 * payments' own golden spec; it is here only as the service answers it.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./dto";
import { ServicesService } from "./services.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "no es un número",
  "25.00",
  "12,5",
  "EUR",
  "hair",
  -5,
  0,
  1,
  1.5,
  1.555,
  4,
  101,
  601,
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

function fieldsOf(cls: new () => object): string[] {
  return [
    ...new Set(
      getMetadataStorage()
        .getTargetValidationMetadatas(cls, "", false, false)
        .map((m) => m.propertyName),
    ),
  ];
}

function messagesOf(cls: new () => object, payloads: Array<Record<string, unknown>>): string[] {
  const found = new Set<string>();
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

const VALID = { name: "Corte mujer", category: "hair", duration: 45, price: 25 };

const classes = Object.entries(dtos).filter(
  ([name, value]) => typeof value === "function" && /Dto$/.test(name),
) as Array<[string, new () => object]>;

describe("service forms, message by message", () => {
  it("there are forms to check", () => {
    expect(classes.map(([name]) => name).sort()).toEqual(["CreateServiceDto", "UpdateServiceDto"]);
  });

  for (const [name, cls] of classes) {
    it(`${name}: every field given the same junk`, () => {
      const fields = fieldsOf(cls);
      expect(messagesOf(cls, JUNK.map((junk) => Object.fromEntries(fields.map((f) => [f, junk]))))).toMatchSnapshot();
    });

    it(`${name}: field by field`, () => {
      expect(
        fieldsOf(cls).map((field) => [field, messagesOf(cls, JUNK.map((junk) => ({ ...VALID, [field]: junk })))]),
      ).toMatchSnapshot();
    });

    it(`${name}: just outside each limit, and just inside`, () => {
      const cases: Array<[string, Record<string, unknown>]> = [
        ["nothing wrong", {}],
        ["a name of spaces", { name: "   " }],
        ["4 minutes", { duration: 4 }],
        ["5 minutes", { duration: 5 }],
        ["600 minutes", { duration: 600 }],
        ["601 minutes", { duration: 601 }],
        ["7.5 minutes", { duration: 7.5 }],
        ["a price sent as text", { price: "25.00" }],
        ["a price of three decimals", { price: 25.555 }],
        ["a price below zero", { price: -0.01 }],
        ["the highest price", { price: 100000 }],
        ["over the highest price", { price: 100000.01 }],
        ["a currency nothing handles", { currency: "BTC" }],
        ["a currency in lower case", { currency: "eur" }],
        ["no days ahead", { maxAdvanceBooking: 0 }],
        ["731 days ahead", { maxAdvanceBooking: 731 }],
        ["half a day ahead", { maxAdvanceBooking: 0.5 }],
        ["notice below zero", { minAdvanceBooking: -1 }],
        ["721 hours of notice", { minAdvanceBooking: 721 }],
        ["notice of half an hour", { minAdvanceBooking: 0.5 }],
        ["cleanup below zero", { bufferTime: -1 }],
        ["241 minutes of cleanup", { bufferTime: 241 }],
        ["cleanup of half a minute", { bufferTime: 0.5 }],
        ["a deposit that is not an amount", { depositAmount: "mucho" }],
        ["a deposit below zero", { depositAmount: -1 }],
        ["a percentage that is not one", { depositPercentage: "la mitad" }],
        ["a percentage below zero", { depositPercentage: -1 }],
        ["a percentage over 100", { depositPercentage: 500 }],
      ];
      expect(cases.map(([what, change]) => [what, messagesOf(cls, [{ ...VALID, ...change }])])).toMatchSnapshot();
    });
  }
});

describe("why saving a service is refused", () => {
  const stored = {
    id: "s1",
    tenantId: "t1",
    name: "Corte mujer",
    price: "25.00",
    currency: "EUR",
    depositRequired: false,
    depositAmount: null,
    depositPercentage: null,
    allowPrepay: false,
  };
  const db = (service: unknown): any => ({
    tenant: { findUnique: async () => ({ country: "ES", currency: "EUR" }) },
    service: {
      findFirst: async () => service,
      create: async (q: any) => q.data,
      update: async (q: any) => q.data,
    },
  });

  it("creating", async () => {
    const svc = new ServicesService(db(null));
    expect([
      ["a deposit with no amount", await answerOf(() => svc.create("t1", { ...VALID, depositRequired: true } as any))],
      [
        "a deposit over the price",
        await answerOf(() => svc.create("t1", { ...VALID, depositRequired: true, depositAmount: 80 } as any)),
      ],
      ["another country's currency", await answerOf(() => svc.create("t1", { ...VALID, currency: "MXN" } as any))],
    ]).toMatchSnapshot();
  });

  it("editing", async () => {
    expect([
      ["not there", await answerOf(() => new ServicesService(db(null)).update("t1", "s1", { name: "Corte" } as any))],
      [
        "a deposit with no amount",
        await answerOf(() => new ServicesService(db(stored)).update("t1", "s1", { depositRequired: true } as any)),
      ],
      [
        "another country's currency",
        await answerOf(() => new ServicesService(db(stored)).update("t1", "s1", { currency: "MXN" } as any)),
      ],
      ["seen from outside: not there", await answerOf(() => new ServicesService(db(null)).findPublicOne("t1", "s1"))],
    ]).toMatchSnapshot();
  });
});
