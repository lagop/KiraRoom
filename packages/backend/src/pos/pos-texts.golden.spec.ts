/**
 * What the till answers with, word by word: the messages of its forms (the
 * ticket, the cash drawer, the products) when something is typed wrong, and
 * the reasons a sale, a discount, a payment, a drawer movement or a stock
 * change is refused.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/pos.es.json). This file was written BEFORE that move
 * and its snapshot was taken from the old code, so the move cannot change a
 * word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { BadRequestException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as cashDtos from "./dto/cash-session.dto";
import * as posDtos from "./dto/pos.dto";
import { drawerClosed } from "./cash-session-lock";
import { checkedBreakdown } from "./cash-session-math";
import { CashSessionsService } from "./cash-sessions.service";
import { applyDiscounts, assertDiscountAllowed, discountCents } from "./pos-discounts";
import { takeGiftFromStock, type GiftLine } from "./pos-loyalty-gift";
import { settleTenders } from "./pos-tenders";
import { PosService } from "./pos.service";
import { ProductService } from "./product.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "no es una fecha",
  "sin-espacios",
  -5,
  0,
  1.5,
  50,
  150,
  1000.12345,
  1e12,
  true,
  [],
  [{}],
  Array.from({ length: 201 }, () => ({})),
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

/** What a function refuses with: the body of its exception, or what it returned. */
function said(err: unknown): unknown {
  const e = err as { getResponse?: () => unknown; message?: string };
  return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
}
function answer(run: () => unknown): unknown {
  try {
    return run();
  } catch (err) {
    return said(err);
  }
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
 * every write does nothing. `over` says what a table answers instead
 * (a value, or a function of the query); `raw` what the raw queries find
 * (the cash drawer's lock query: the open session).
 */
function emptyDb(over: Record<string, Row> = {}, raw: unknown[] = []): any {
  const db: any = new Proxy(
    {},
    {
      get(_target, table: string) {
        if (table === "then") return undefined;
        if (table === "$queryRaw") return async () => raw;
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

const uniqueViolation = () => {
  throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
};

const T = "t1";
const OWNER = { id: "u-owner", role: "owner" };
const STAFF = { id: "u-me", role: "staff" };

describe("till forms, message by message", () => {
  const classes = Object.entries({ ...posDtos, ...cashDtos }).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.length).toBeGreaterThan(10);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }

  it("a discount's value, by its kind", () => {
    expect(
      messagesOf(posDtos.PosDiscountDto, [
        { type: "fixed", value: 1.5 },
        { type: "fixed", value: -1 },
        { type: "percentage", value: 150 },
        { type: "percentage", value: 12.123 },
        { type: "otro", value: 5 },
        { type: "percentage", value: 5, reason: "x".repeat(121) },
      ]),
    ).toMatchSnapshot();
  });

  it("a promotion code", () => {
    expect(
      messagesOf(posDtos.PosQuoteDto, [{ promotionCode: "DOS PALABRAS" }, { promotionCode: "X".repeat(51) }]),
    ).toMatchSnapshot();
  });
});

describe("why the till refuses", () => {
  it("cash with the drawer closed", () => {
    expect(drawerClosed().getResponse()).toMatchSnapshot();
  });

  it("a count by coins and notes", () => {
    expect([
      answer(() => checkedBreakdown({ "3": 1 }, 3)),
      answer(() => checkedBreakdown({ "5000": 1.5 }, 5000)),
      answer(() => checkedBreakdown({ "5000": -1 }, 5000)),
      answer(() => checkedBreakdown({ "5000": 1 }, 4000)),
      answer(() => checkedBreakdown({ "5000": 1, "200": 0 }, 5000)),
    ]).toMatchSnapshot();
  });

  it("a discount", () => {
    expect([
      answer(() => discountCents({ type: "percentage", value: -1 }, 4000)),
      answer(() => discountCents({ type: "percentage", value: 101 }, 4000)),
      answer(() => discountCents({ type: "fixed", value: 10.5 }, 4000)),
      answer(() => discountCents({ type: "fixed", value: 4001 }, 4000)),
      answer(() => discountCents({ type: "otro" as never, value: 5 }, 4000)),
      answer(() => applyDiscounts([{ price: 500, quantity: 1 }], { type: "fixed", value: 501 }).totalCents),
      answer(() => applyDiscounts([{ price: 123456, quantity: 2, discount: { type: "fixed", value: 246913 } }]).totalCents),
    ]).toMatchSnapshot();
  });

  it("who may give a discount", () => {
    const ticket = (percent: number) =>
      applyDiscounts([{ price: 4000, quantity: 1, discount: { type: "percentage" as const, value: percent } }]);
    expect([
      answer(() => assertDiscountAllowed("staff", 0, ticket(10))),
      answer(() => assertDiscountAllowed("staff", 10, ticket(15))),
      answer(() => assertDiscountAllowed(undefined, 25.9, ticket(50))),
      answer(() => assertDiscountAllowed("staff", 10, ticket(10))),
      answer(() => assertDiscountAllowed("owner", 0, ticket(100))),
    ]).toMatchSnapshot();
  });

  it("what the client hands over", () => {
    expect([
      answer(() => settleTenders([{ method: "gift_card", amount: 1000, giftCardCode: "  " }], 1000)),
      answer(() => settleTenders([{ method: "loyalty_points", amount: 1000 }], 1000)),
      answer(() => settleTenders([{ method: "card", amount: 900 }], 1000)),
      answer(() => settleTenders([{ method: "card", amount: 1500 }], 1000)),
      answer(() => settleTenders([{ method: "cash", amount: 200 }, { method: "bizum", amount: 1000 }], 1000)),
    ]).toMatchSnapshot();
  });

  it("a loyalty gift with no stock", async () => {
    const tx = emptyDb({ product: { findFirst: { quantity: 0, trackInventory: true } } });
    const line = { productId: "prod1", trackInventory: true, description: "Regalo fidelidad: Champú", taxRate: 21 } as GiftLine;
    expect(await answerOf(() => takeGiftFromStock(tx, T, line, "s1"))).toMatchSnapshot();
  });
});

describe("why a sale is refused", () => {
  const services: Row[] = [
    { id: "svc1", tenantId: T, name: "Corte", price: "40.00", isActive: true },
    { id: "svc-off", tenantId: T, name: "Mechas antiguas", price: "60.00", isActive: false },
    { id: "svc-big", tenantId: T, name: "Tratamiento completo", price: "3100.00", isActive: true },
  ];
  const products: Row[] = [
    { id: "prod1", tenantId: T, name: "Champú", price: "10.00", isActive: true, taxRate: null, trackInventory: true, quantity: 0 },
    { id: "prod-off", tenantId: T, name: "Tinte viejo", price: "10.00", isActive: false, taxRate: null, trackInventory: true },
  ];
  const pros: Row[] = [
    { id: "p-me", tenantId: T, userId: "u-me" },
    { id: "p-other", tenantId: T, userId: "u-other" },
  ];
  const world = (over: Record<string, Row> = {}, raw: unknown[] = []) =>
    emptyDb(
      {
        tenant: { findUnique: { fiscalSettings: { pricesIncludeTax: true, defaultTaxRate: 21 }, maxStaffDiscountPercent: 0, timezone: "Europe/Madrid" } },
        service: { findMany: ({ where }: any) => services.filter((s) => where.id.in.includes(s.id)) },
        product: {
          findMany: ({ where }: any) => products.filter((p) => where.id.in.includes(p.id)),
          findFirst: ({ where }: any) => products.find((p) => p.id === where.id) ?? null,
        },
        professional: {
          findFirst: ({ where }: any) => pros.find((p) => p.userId === where.userId) ?? null,
          findMany: ({ where }: any) => pros.filter((p) => where.id.in.includes(p.id)),
        },
        client: { findFirst: ({ where }: any) => (where.id === "c1" ? { id: "c1", taxId: null } : null) },
        ...over,
      },
      raw,
    );
  const till = (db: any = world(), parts: { invoices?: any; giftCards?: any; flags?: any } = {}) =>
    new PosService(db, {} as never, undefined, parts.invoices, parts.giftCards, undefined, parts.flags);
  const corte = { serviceId: "svc1", quantity: 1 };
  const quote = (input: Row, svc = till()) => answerOf(() => svc.quote({ tenantId: T, ...input } as never));
  const checkout = (input: Row, svc = till()) => answerOf(() => svc.processCheckout({ tenantId: T, ...input } as never));

  it("a ticket that cannot be priced", async () => {
    expect([
      await quote({ items: [] }),
      await quote({ items: [{ quantity: 1 }] }),
      await quote({ items: [{ serviceId: "svc1", productId: "prod1", quantity: 1 }] }),
      await quote({ items: [{ productId: "prod1", appointmentId: "a1", quantity: 1 }] }),
      await quote({ items: [{ serviceId: "svc1", appointmentId: "a1", quantity: 1 }] }),
      await quote({ items: [{ serviceId: "no-existe", quantity: 1 }] }),
      await quote({ items: [{ productId: "no-existe", quantity: 1 }] }),
      await quote({ items: [{ serviceId: "svc-off", quantity: 1 }] }),
      await quote({ items: [{ productId: "prod-off", quantity: 1 }] }),
      await quote({ items: [{ ...corte, professionalId: "p-nadie" }] }),
      await quote({ items: [{ ...corte, professionalId: "p-other" }], actor: STAFF }),
      await quote({ items: [corte], clientId: "nadie" }),
      await quote({ items: [corte], appointmentIds: ["a-nada"] }),
      await quote({ items: [corte], loyaltyRewardId: "r1", clientId: "c1" }),
    ]).toMatchSnapshot();
  });

  it("someone else's appointment", async () => {
    const db = world({ appointment: { findMany: [{ id: "a1", professionalId: "p-other", status: "confirmed", paymentStatus: "pending" }] } });
    expect(await quote({ appointmentIds: ["a1"], actor: STAFF }, till(db))).toMatchSnapshot();
  });

  it("gift cards the till cannot sell", async () => {
    const card = { giftCards: [{ amountCents: 5000 }] };
    expect([
      await quote(card),
      await quote(card, till(world(), { giftCards: {}, flags: { isEnabled: async () => false } })),
    ]).toMatchSnapshot();
  });

  it("a promotion code", async () => {
    const promotion = {
      id: "pr1",
      code: "CERO",
      name: "Cero",
      type: "PERCENTAGE",
      value: 0,
      minOrderValue: null,
      maxUses: null,
      maxUsesPerClient: null,
      usedCount: 0,
      startDate: null,
      endDate: null,
      isActive: true,
      applicableServices: [],
      services: [],
    };
    expect([
      await quote({ items: [corte], promotionCode: " noexiste " }),
      await quote({ items: [corte], promotionCode: "cero" }, till(world({ promotion: { findFirst: promotion } }))),
    ]).toMatchSnapshot();
  });

  it("a sale over the simplified invoice's limit", async () => {
    const big = { items: [{ serviceId: "svc-big", quantity: 1 }] };
    expect([
      ((await till().quote({ tenantId: T, ...big } as never)) as Row).invoice,
      await checkout({ ...big, payments: [{ method: "card", amount: 310000 }] }),
    ]).toMatchSnapshot();
  });

  it("a payment the till cannot take", async () => {
    expect([
      await checkout({ items: [corte], payments: [{ method: "cash", amount: 4000 }] }),
      await checkout({ items: [corte], payments: [{ method: "wallet", amount: 4000 }] }),
      await checkout({
        items: [corte],
        payments: [
          { method: "gift_card", amount: 2000, giftCardCode: "AAA" },
          { method: "gift_card", amount: 2000, giftCardCode: "BBB" },
        ],
      }),
      await checkout(
        { giftCards: [{ amountCents: 5000 }], payments: [{ method: "gift_card", amount: 5000, giftCardCode: "AAA" }] },
        till(world(), { giftCards: {} }),
      ),
      await checkout({ items: [corte], clientId: "c1", loyaltyRewardId: "r1", payments: [{ method: "card", amount: 4000 }] }),
      await checkout({ items: [corte], payments: [{ method: "card", amount: 3000 }] }),
    ]).toMatchSnapshot();
  });

  it("a sale that stops while it is written", async () => {
    expect([
      await checkout({ items: [corte], payments: [{ method: "gift_card", amount: 4000, giftCardCode: "AAA" }] }),
      await checkout({ items: [{ productId: "prod1", quantity: 2 }], payments: [{ method: "card", amount: 2000 }] }),
    ]).toMatchSnapshot();
  });

  it("a discount on an appointment invoiced already", async () => {
    const discounts = new Map([["a1", { catalogueCents: 500 }]]);
    const invoice = (status: string) => world({ invoice: { findMany: [{ id: "i1", sourceId: "a1", status, series: "A", number: "000001" }] } });
    const full = {
      assertCreditable: async () => {
        throw new BadRequestException("Solo quedan 2,00 € por rectificar de esta factura");
      },
    };
    const rectify = (svc: PosService) => answerOf(() => (svc as any).invoicesToRectify(T, discounts));
    expect([
      await rectify(till(invoice("issued"))),
      await rectify(till(invoice("cancelled"), { invoices: {} })),
      await rectify(till(invoice("issued"), { invoices: full })),
    ]).toMatchSnapshot();
  });

  it("a ticket or a sale that is not there, or not theirs", async () => {
    const mine = world({ posSale: { findFirst: { id: "s1", tenantId: T, createdById: "u-other" } } });
    expect([
      await answerOf(() => till().getReceipt(T, "s-nada")),
      await answerOf(() => till(mine).getReceipt(T, "s1", STAFF as never)),
      await answerOf(() => till().getOrder(T, "p-nada")),
    ]).toMatchSnapshot();
  });
});

describe("why the cash drawer refuses", () => {
  const audit = { record: async () => ({}) } as never;
  const drawer = (db: any) => new CashSessionsService(db, audit);
  const session = { id: "cs1", tenantId: T, status: "open", openingFloatCents: 1000, openedById: "u-owner", closedById: null, openedAt: new Date("2026-12-01T08:00:00Z") };
  const open = [{ id: "cs1" }];

  it("opening it twice", async () => {
    const db = emptyDb({ cashSession: { create: uniqueViolation } });
    expect(await answerOf(() => drawer(db).open(T, OWNER, { openingFloatCents: 1000 }))).toMatchSnapshot();
  });

  it("money in and out", async () => {
    const move = (db: any, dto: Row, sessionId = "cs1") =>
      answerOf(() => drawer(db).addMovement(T, sessionId, OWNER, { type: "out", amountCents: 5000, reason: "Cambio", ...dto } as never));
    expect([
      await move(emptyDb({}, open), { reason: "   " }),
      await move(emptyDb(), {}),
      await move(emptyDb({}, open), {}, "cs-otra"),
      await move(emptyDb({ cashSession: { findFirst: session } }, open), {}),
    ]).toMatchSnapshot();
  });

  it("closing it", async () => {
    const close = (db: any, dto: Row = {}) =>
      answerOf(() => drawer(db).close(T, "cs1", OWNER, { countedCashCents: 5000, ...dto } as never));
    expect([
      await close(emptyDb({}, open), { breakdown: { "3": 1 } }),
      await close(emptyDb({}, open), { breakdown: { "5000": 0.5 } }),
      await close(emptyDb({}, open), { breakdown: { "2000": 1 } }),
      await close(emptyDb()),
      await close(emptyDb({ cashSession: { findFirst: { id: "cs1" } } })),
    ]).toMatchSnapshot();
  });

  it("a report that is not there, or not theirs", async () => {
    const closed = { ...session, status: "closed", closedById: "u-owner" };
    expect([
      await answerOf(() => drawer(emptyDb()).report(T, "cs-nada", OWNER)),
      await answerOf(() => drawer(emptyDb({ cashSession: { findFirst: closed } })).report(T, "cs1", STAFF)),
    ]).toMatchSnapshot();
  });
});

describe("why a product or its stock is refused", () => {
  const product = { id: "prod1", tenantId: T, name: "Champú", quantity: 2, isActive: true };
  const shelf = (over: Row = {}, others: Record<string, Row> = {}) =>
    new ProductService(emptyDb({ product: { findFirst: product, ...over }, ...others }));

  it("a product", async () => {
    const historyKept = () => {
      throw Object.assign(new Error("Foreign key constraint failed"), { code: "P2003" });
    };
    expect([
      await answerOf(() => shelf({ create: uniqueViolation }).createProduct(T, { name: "Champú", price: 10, sku: "CH-1" } as never)),
      await answerOf(() => shelf({ update: uniqueViolation }).updateProduct(T, "prod1", { sku: "CH-1" } as never)),
      await answerOf(() => shelf({ findFirst: null }).getProduct(T, "nada")),
      await answerOf(() => shelf({ delete: historyKept }).deleteProduct(T, "prod1")),
      await answerOf(() => shelf().createCategory(T, { name: "Color", parentId: "cat-nada" })),
      await answerOf(() => shelf().getOrder(T, "pedido-nada")),
    ]).toMatchSnapshot();
  });

  it("its stock", async () => {
    expect([
      await answerOf(() => shelf().adjustInventory({ tenantId: T, productId: "prod1", type: "expired", quantity: 3 } as never)),
      await answerOf(() => shelf().adjustInventory({ tenantId: T, productId: "prod1", type: "restock", quantity: 5 } as never)),
    ]).toMatchSnapshot();
  });
});
