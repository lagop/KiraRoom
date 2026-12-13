/**
 * What promotions answer with, word by word: the messages of the promotion
 * form when something is typed wrong, the reasons a code cannot be used (the
 * till and "is this code good today?" read the same ones), and what
 * creating, editing or deleting a promotion is refused with.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/promotion.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./dto/promotion.dto";
import {
  assertClientMayUse,
  claimPromotionIn,
  promotionOnLines,
  promotionProblem,
  type TillPromotion,
} from "./promotion-at-till";
import { PromotionsService } from "./promotions.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(2100) + " ñ!",
  "no es una fecha",
  "con espacio",
  "VERANO10",
  "PERCENTAGE",
  -5,
  0,
  0.5,
  1.005,
  50,
  1e12,
  true,
  [],
  [{}],
  Array.from({ length: 201 }, () => "x"),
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
const SERVICE = "3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b";
const MADRID = "Europe/Madrid";
const NOW = new Date("2026-12-13T10:00:00.000Z");
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

const promo = (over: Partial<TillPromotion> = {}): TillPromotion => ({
  id: "p-1",
  code: "VERANO10",
  name: "Verano",
  type: "PERCENTAGE",
  value: 10,
  minOrderValue: 0,
  maxUses: null,
  maxUsesPerClient: null,
  usedCount: 0,
  startDate: day("2026-12-01"),
  endDate: day("2026-12-31"),
  isActive: true,
  archivedAt: null,
  applicableServiceIds: [],
  applicableProductIds: [],
  ...over,
});

describe("promotion forms, message by message", () => {
  const classes = Object.entries(dtos).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.length).toBeGreaterThanOrEqual(2);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }

  it("a code with a space in it", () => {
    const valid = { name: "Verano", code: "VERANO10", type: "PERCENTAGE", value: 10, startDate: "2026-12-01" };
    expect([
      messagesOf(dtos.CreatePromotionDto, [{ ...valid, code: "VERANO 10" }]),
      messagesOf(dtos.CreatePromotionDto, [valid]),
    ]).toMatchSnapshot();
  });
});

describe("why a code cannot be used now", () => {
  it("each reason, in the order it is checked", () => {
    const why = (over: Partial<TillPromotion>, now = NOW) => promotionProblem(promo(over), now, MADRID);
    expect([
      ["switched off", why({ isActive: false })],
      ["deleted after use", why({ archivedAt: day("2026-12-05") })],
      ["a buy X get Y", why({ type: "BUY_X_GET_Y" })],
      ["not started", why({ startDate: day("2026-12-20") })],
      ["over", why({ endDate: day("2026-12-10") })],
      ["its last day, in the evening", why({ endDate: day("2026-12-13") }, new Date("2026-12-13T22:30:00.000Z"))],
      ["the day after its last", why({ endDate: day("2026-12-13") }, new Date("2026-12-13T23:30:00.000Z"))],
      ["all its uses taken", why({ maxUses: 20, usedCount: 20 })],
      ["switched off and used up", why({ isActive: false, maxUses: 20, usedCount: 20 })],
      ["nothing wrong", why({})],
      ["nothing wrong: no end", why({ endDate: null })],
    ]).toMatchSnapshot();
  });
});

describe("why the till refuses a promotion on a ticket", () => {
  const LINES = [
    { kind: "service", serviceId: "otro-servicio", netCents: 2500, taxRate: 21 },
    { kind: "product", productId: "un-producto", netCents: 1250, taxRate: 21 },
  ];

  it("the minimum order, the services it is for", () => {
    const on = (over: Partial<TillPromotion>, lines = LINES, orderCents = 3750) =>
      answer(() => promotionOnLines(promo(over), lines, orderCents));
    expect([
      ["under the minimum", on({ minOrderValue: 50 })],
      ["under the minimum, thousands", on({ minOrderValue: 1500.5 }, LINES, 123456)],
      ["under the minimum, a ticket below zero", on({ minOrderValue: 20 }, LINES, -300)],
      ["only for a service that is not on the ticket", on({ applicableServiceIds: [SERVICE] })],
      ["only for a product that is not on the ticket", on({ applicableProductIds: ["otro-producto"] })],
      ["an empty ticket", on({}, [])],
      ["a ticket worth nothing", on({}, [{ kind: "service", serviceId: "otro-servicio", netCents: 0, taxRate: 21 }])],
      ["nothing wrong", on({ minOrderValue: 30 })],
    ]).toMatchSnapshot();
  });

  it("the limit per client", async () => {
    const used = (n: number) => emptyDb({ promotionUsage: { count: n } });
    expect([
      ["no client on the ticket", await answerOf(() => assertClientMayUse(used(0), promo({ maxUsesPerClient: 1 }), null))],
      ["she used it already", await answerOf(() => assertClientMayUse(used(1), promo({ maxUsesPerClient: 1 }), "c-1"))],
      ["she has one use left", await answerOf(() => assertClientMayUse(used(1), promo({ maxUsesPerClient: 2 }), "c-1"))],
      ["no limit per client", await answerOf(() => assertClientMayUse(used(9), promo({}), null))],
    ]).toMatchSnapshot();
  });

  it("the use claimed when the sale is charged", async () => {
    const claim = (stored: Row | null, p: Partial<TillPromotion> = {}, count = 0, usedByClient = 0) =>
      answerOf(() =>
        claimPromotionIn(
          emptyDb({
            promotion: { updateMany: { count }, findFirst: stored },
            promotionUsage: { count: usedByClient, create: { id: "u-1" } },
          }),
          { tenantId: T, promotion: promo(p), clientId: "c-1", saleId: "s-1", appointmentId: null, discountCents: 250 },
        ),
      );
    const row = { usedCount: 3, maxUses: null, isActive: true, archivedAt: null };
    expect([
      ["another till took the last use", await claim({ ...row, usedCount: 20, maxUses: 20 }, { maxUses: 20, usedCount: 19 })],
      ["switched off meanwhile", await claim({ ...row, isActive: false })],
      ["deleted meanwhile", await claim({ ...row, archivedAt: day("2026-12-13") })],
      ["changed meanwhile", await claim(row)],
      ["gone meanwhile", await claim(null)],
      ["claimed, but she used it already", await claim(row, { maxUsesPerClient: 1 }, 1, 1)],
      ["nothing wrong", await claim(row, {}, 1)],
    ]).toMatchSnapshot();
  });
});

describe("why creating, editing or deleting a promotion is refused", () => {
  const create = { name: "Verano", code: " verano10 ", type: "PERCENTAGE", value: 10, startDate: "2026-12-01" } as any;
  const stored = { id: "p-1", tenantId: T, code: "VERANO10", name: "Verano", type: "PERCENTAGE", value: 10, archivedAt: null };

  it("a new promotion", async () => {
    const svc = (over: Record<string, Row> = {}) => new PromotionsService(emptyDb(over));
    expect([
      ["a percent over a hundred", await answerOf(() => svc().create(T, { ...create, value: 150 }))],
      ["a code already in use", await answerOf(() => svc({ promotion: { findFirst: { archivedAt: null } } }).create(T, create))],
      [
        "the code of a deleted promotion",
        await answerOf(() => svc({ promotion: { findFirst: { archivedAt: day("2026-11-01") } } }).create(T, create)),
      ],
      [
        "a service of another salon",
        await answerOf(() => svc().create(T, { ...create, applicableServiceIds: [SERVICE] })),
      ],
      ["nothing wrong", await answerOf(() => svc().create(T, create))],
    ]).toMatchSnapshot();
  });

  it("one that is not this salon's, an edit, a delete", async () => {
    const none = new PromotionsService(emptyDb());
    const own = (over: Record<string, Row> = {}) => new PromotionsService(emptyDb({ promotion: { findFirst: stored }, ...over }));
    expect([
      ["reading it", await answerOf(() => none.getOne("p-9", T))],
      ["editing it", await answerOf(() => none.update("p-9", T, { name: "Otra" } as any))],
      ["deleting it", await answerOf(() => none.delete("p-9", T))],
      ["its percent raised over a hundred", await answerOf(() => own().update("p-1", T, { value: 120 } as any))],
      [
        "an amount turned into a percent over a hundred",
        await answerOf(() =>
          new PromotionsService(emptyDb({ promotion: { findFirst: { ...stored, type: "FIXED", value: 150 } } })).update("p-1", T, {
            type: "PERCENTAGE",
          } as any),
        ),
      ],
      ["a service of another salon", await answerOf(() => own().update("p-1", T, { applicableServiceIds: [SERVICE] } as any))],
      [
        "deleting one a running campaign sends",
        await answerOf(() => own({ emailCampaign: { findFirst: { name: "Te echamos de menos" } } }).delete("p-1", T)),
      ],
    ]).toMatchSnapshot();
  });

  it("is this code good today?", async () => {
    const ask = (row: Row | null) => new PromotionsService(emptyDb({ promotion: { findFirst: row } })).validateCode(T, " verano10 ");
    const full = { ...promo(), description: "Diez por ciento", startDate: day("2020-01-01"), endDate: null };
    expect([
      ["a code no promotion has", await ask(null)],
      ["switched off", await ask({ ...full, isActive: false })],
      ["a buy X get Y", await ask({ ...full, type: "BUY_X_GET_Y" })],
      ["not started", await ask({ ...full, startDate: day("2999-01-01") })],
      ["over", await ask({ ...full, endDate: day("2020-12-31") })],
      ["all its uses taken", await ask({ ...full, maxUses: 3, usedCount: 3 })],
      ["good", await ask(full)],
    ]).toMatchSnapshot();
  });
});
