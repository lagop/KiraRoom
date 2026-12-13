/**
 * What the salon's payments answer with, word by word: the messages of the
 * payment, refund and wallet forms when something is typed wrong, and the
 * reasons a charge, a refund by lines or a service's online-payment settings
 * are refused.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/payment.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as bodyDtos from "./dto/payment-bodies.dto";
import * as queryDtos from "./payments-query";
import { assertChargeable } from "./appointment-payment";
import { onlinePaymentSettingsProblem } from "./online-payment-policy";
import { paymentWhere } from "./payments-query";
import { drawerClosedForRefund } from "./payments.service";
import { requestedLines, SaleLineForRefund } from "./refund-lines";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "no es una fecha",
  -5,
  0,
  1000.12345,
  1e12,
  true,
  [],
  [{}],
  [{ lineId: "x", quantity: 0 }, { lineId: "x", quantity: 1.5 }, { lineId: "x", quantity: 1e9 }],
  Array.from({ length: 201 }, () => ({})),
  {},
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

/** What a function refuses with: the body of its exception, or what it returned. */
function answer(run: () => unknown): unknown {
  try {
    return run();
  } catch (err) {
    const e = err as { getResponse?: () => unknown; message?: string };
    return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
  }
}

describe("payment forms, message by message", () => {
  const classes = Object.entries({ ...bodyDtos, ...queryDtos }).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.length).toBeGreaterThan(5);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }
});

describe("why a payment is refused", () => {
  it("an appointment that cannot be charged", () => {
    const apt = { id: "a1", status: "completed", paymentStatus: "pending" } as never as Parameters<typeof assertChargeable>[0];
    expect([
      answer(() => assertChargeable({ ...apt, status: "cancelled" } as never)),
      answer(() => assertChargeable({ ...apt, status: "no_show" } as never)),
      answer(() => assertChargeable({ ...apt, paymentStatus: "paid" } as never)),
      answer(() => assertChargeable(apt)),
    ]).toMatchSnapshot();
  });

  it("cash given back with the drawer closed", () => {
    expect(drawerClosedForRefund().getResponse()).toMatchSnapshot();
  });

  it("the dates of the payments list", () => {
    expect([
      answer(() => paymentWhere("t1", { dateFrom: "2026-13-45" })),
      answer(() => paymentWhere("t1", { dateTo: "nada" })),
      answer(() => paymentWhere("t1", { dateFrom: "2026-10-05", dateTo: "2026-10-01" })),
    ]).toMatchSnapshot();
  });

  it("a service's online-payment settings", () => {
    expect([
      onlinePaymentSettingsProblem({ price: 30, depositRequired: true }),
      onlinePaymentSettingsProblem({ price: 30, depositRequired: true, depositAmount: 5, depositPercentage: 20 }),
      onlinePaymentSettingsProblem({ price: 30, depositRequired: true, depositPercentage: 120 }),
      onlinePaymentSettingsProblem({ price: 30, depositRequired: true, depositAmount: 40 }),
      onlinePaymentSettingsProblem({ price: 0.3, allowPrepay: true }),
      onlinePaymentSettingsProblem({ price: 30, depositRequired: true, depositAmount: 10 }),
    ]).toMatchSnapshot();
  });

  it("the lines of a refund", () => {
    const line = (over: Partial<SaleLineForRefund>): SaleLineForRefund => ({
      id: "l1",
      kind: "product",
      description: "Champú",
      quantity: 3,
      totalCents: 3000,
      refundedQuantity: 0,
      refundedCents: 0,
      ...over,
    });
    const sale = [
      line({}),
      line({ id: "l2", kind: "gift_card", description: "Tarjeta regalo" }),
      line({ id: "l3", kind: "service", description: "Corte", appointmentId: "a1" }),
      line({ id: "l4", description: "Mascarilla", refundedQuantity: 3, refundedCents: 3000 }),
      line({ id: "l5", description: "Sérum", refundedQuantity: 1, refundedCents: 1000 }),
    ];
    const ask = (...requests: Array<[string, number]>) =>
      answer(() => requestedLines(sale, requests.map(([lineId, quantity]) => ({ lineId, quantity }))).length);
    expect([
      ask(["otra", 1]),
      ask(["l1", 1], ["l1", 1]),
      ask(["l2", 1]),
      ask(["l3", 1]),
      ask(["l1", 0]),
      ask(["l1", 1.5]),
      ask(["l4", 1]),
      ask(["l5", 3]),
      ask(["l1", 2]),
    ]).toMatchSnapshot();
  });
});
