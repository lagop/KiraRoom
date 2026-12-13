/**
 * What the loyalty programme answers with, word by word: the messages of its
 * forms (the programme, a reward, a level, a manual adjustment) when
 * something is typed wrong, and the reasons a reward, a level, a sign-up, an
 * adjustment or a redemption at the till is refused.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/loyalty.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./loyalty.dto";
import { discountValueProblem } from "./loyalty.dto";
import { LoyaltyService } from "./loyalty.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(1200) + " ñ!",
  "no es una fecha",
  "discount",
  -5,
  0,
  0.5,
  1.5,
  50,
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

const uniqueViolation = () => {
  throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
};

const T = "t1";
const CLIENT = "c-1";
const SERVICE = "3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b";
const PRODUCT = "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";

const PROGRAM: Row = {
  id: "prog-1",
  tenantId: T,
  isActive: true,
  earnMode: "per_euro",
  pointsPerEuro: 1,
  pointsPerVisit: 0,
  minPointsRedemption: 0,
  welcomePoints: 0,
  autoEnroll: true,
};
const MEMBER: Row = {
  id: "m-1",
  clientId: CLIENT,
  programId: PROGRAM.id,
  currentPoints: 500,
  lifetimePoints: 500,
  tierId: null,
};
const REWARD: Row = {
  id: "r-1",
  programId: PROGRAM.id,
  name: "Corte gratis",
  description: null,
  type: "discount",
  pointsCost: 100,
  discountPercent: 10,
  discountAmount: null,
  freeServiceId: null,
  productId: null,
  isActive: true,
  maxRedemptions: null,
  currentRedemptions: 5,
  expiresAt: null,
};

function loyalty(db: any, unlocked = true): LoyaltyService {
  return new LoyaltyService(db, { isFeatureUnlocked: async () => unlocked } as any);
}

describe("loyalty forms, message by message", () => {
  const classes = Object.entries(dtos).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.length).toBeGreaterThanOrEqual(7);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }

  it("a discount reward: a percent or an amount, one of them", () => {
    const reward = { name: "Descuento", type: "discount", pointsCost: 100 };
    expect([
      ["both", messagesOf(dtos.LoyaltyRewardDto, [{ ...reward, discountPercent: 10, discountAmount: 500 }])],
      ["neither", messagesOf(dtos.LoyaltyRewardDto, [{ ...reward }])],
      ["both at zero", messagesOf(dtos.LoyaltyRewardDto, [{ ...reward, discountPercent: 0, discountAmount: 0 }])],
      ["a percent", messagesOf(dtos.LoyaltyRewardDto, [{ ...reward, discountPercent: 10 }])],
      ["another kind of reward", messagesOf(dtos.LoyaltyRewardDto, [{ ...reward, type: "voucher" }])],
      ["an edit with both", messagesOf(dtos.UpdateLoyaltyRewardDto, [{ discountPercent: 10, discountAmount: 500 }])],
      ["an edit with one", messagesOf(dtos.UpdateLoyaltyRewardDto, [{ discountAmount: 500 }])],
    ]).toMatchSnapshot();
  });
});

describe("why a discount reward is refused", () => {
  it("each case", () => {
    expect([
      ["both", discountValueProblem("discount", 10, 500)],
      ["neither", discountValueProblem("discount", null, null)],
      ["zeros", discountValueProblem("discount", 0, 0)],
      ["a percent", discountValueProblem("discount", 10, null)],
      ["an amount", discountValueProblem("discount", undefined, 500)],
      ["not a discount", discountValueProblem("product", 10, 500)],
    ]).toMatchSnapshot();
  });
});

describe("why a reward or a level is refused", () => {
  const withProgram = (over: Record<string, Row> = {}) => emptyDb({ loyaltyProgram: { findFirst: PROGRAM }, ...over });
  const discount = { name: "Descuento", type: "discount", pointsCost: 100, discountPercent: 10 } as any;

  it("a new reward", async () => {
    expect([
      ["no programme yet", await answerOf(() => loyalty(emptyDb()).createReward(T, discount))],
      [
        "a free service with no service",
        await answerOf(() => loyalty(withProgram()).createReward(T, { ...discount, type: "free_service" })),
      ],
      [
        "a service of another salon",
        await answerOf(() =>
          loyalty(withProgram()).createReward(T, { ...discount, type: "free_service", freeServiceId: SERVICE }),
        ),
      ],
      [
        "a product reward with no product",
        await answerOf(() => loyalty(withProgram()).createReward(T, { ...discount, type: "product" })),
      ],
      [
        "a product of another salon",
        await answerOf(() => loyalty(withProgram()).createReward(T, { ...discount, type: "product", productId: PRODUCT })),
      ],
      [
        "a percent and an amount",
        await answerOf(() => loyalty(withProgram()).createReward(T, { ...discount, discountAmount: 500 })),
      ],
      [
        "no discount at all",
        await answerOf(() => loyalty(withProgram()).createReward(T, { ...discount, discountPercent: 0 })),
      ],
      ["nothing wrong", await answerOf(() => loyalty(withProgram()).createReward(T, discount))],
    ]).toMatchSnapshot();
  });

  it("an edit of a reward, removing one", async () => {
    const stored = (over: Row = {}) => emptyDb({ loyaltyReward: { findFirst: { ...REWARD, ...over } } });
    expect([
      ["not this salon's", await answerOf(() => loyalty(emptyDb()).updateReward(T, "r-9", { name: "Otra" } as any))],
      ["a limit under what was redeemed", await answerOf(() => loyalty(stored()).updateReward(T, "r-1", { maxRedemptions: 2 } as any))],
      [
        "a limit under what was redeemed, once",
        await answerOf(() => loyalty(stored({ currentRedemptions: 1 })).updateReward(T, "r-1", { maxRedemptions: 0 } as any)),
      ],
      ["now a product, none chosen", await answerOf(() => loyalty(stored()).updateReward(T, "r-1", { type: "product" } as any))],
      [
        "now a product of another salon",
        await answerOf(() => loyalty(stored()).updateReward(T, "r-1", { type: "product", productId: PRODUCT } as any)),
      ],
      ["now a free service, none chosen", await answerOf(() => loyalty(stored()).updateReward(T, "r-1", { type: "free_service" } as any))],
      [
        "a free service of another salon",
        await answerOf(() => loyalty(stored({ type: "free_service", freeServiceId: SERVICE })).updateReward(T, "r-1", { name: "Otra" } as any)),
      ],
      ["an amount on top of its percent", await answerOf(() => loyalty(stored()).updateReward(T, "r-1", { discountAmount: 500 } as any))],
      ["its percent taken away", await answerOf(() => loyalty(stored()).updateReward(T, "r-1", { discountPercent: 0 } as any))],
      ["nothing wrong", await answerOf(() => loyalty(stored()).updateReward(T, "r-1", { name: "Otra" } as any))],
      ["removing one that is not this salon's", await answerOf(() => loyalty(emptyDb()).deleteReward(T, "r-9"))],
    ]).toMatchSnapshot();
  });

  it("a level", async () => {
    const level = { name: "Oro", minPoints: 1000, pointsMultiplier: 1.5 } as any;
    const taken = { loyaltyTier: { findFirst: { id: "l-1", programId: PROGRAM.id }, create: uniqueViolation, update: uniqueViolation } };
    expect([
      ["no programme yet", await answerOf(() => loyalty(emptyDb()).createTier(T, level))],
      ["a name already used", await answerOf(() => loyalty(withProgram(taken)).createTier(T, level))],
      ["an edit of one that is not this salon's", await answerOf(() => loyalty(emptyDb()).updateTier(T, "l-9", level))],
      ["an edit to a name already used", await answerOf(() => loyalty(emptyDb(taken)).updateTier(T, "l-1", { name: "Plata" } as any))],
      ["an edit that sends no name, refused as a duplicate", await answerOf(() => loyalty(emptyDb(taken)).updateTier(T, "l-1", { minPoints: 5 } as any))],
      ["removing one that is not this salon's", await answerOf(() => loyalty(emptyDb()).deleteTier(T, "l-9"))],
    ]).toMatchSnapshot();
  });
});

describe("why a sign-up or an adjustment is refused", () => {
  it("signing a client up, her loyalty block", async () => {
    expect([
      ["no programme", await answerOf(() => loyalty(emptyDb()).enroll(T, CLIENT, "staff"))],
      [
        "the programme switched off",
        await answerOf(() => loyalty(emptyDb({ loyaltyProgram: { findFirst: { ...PROGRAM, isActive: false } } })).enroll(T, CLIENT, "staff")),
      ],
      [
        "a client of another salon",
        await answerOf(() => loyalty(emptyDb({ loyaltyProgram: { findFirst: PROGRAM } })).enroll(T, CLIENT, "staff")),
      ],
      ["the block of a client of another salon", await answerOf(() => loyalty(emptyDb()).clientSummary(T, CLIENT))],
    ]).toMatchSnapshot();
  });

  it("points added or taken by hand", async () => {
    const member = (balance: number | null, after = 0) =>
      emptyDb({
        loyaltyMember: {
          findFirst: MEMBER,
          findUnique: balance === null ? null : { ...MEMBER, currentPoints: balance },
          update: { ...MEMBER, currentPoints: after },
        },
      });
    const take = { points: -50, reason: "Corrección" } as any;
    expect([
      ["not a member of this salon", await answerOf(() => loyalty(emptyDb()).adjust(T, "m-9", take))],
      ["more than she has", await answerOf(() => loyalty(member(40)).adjust(T, "m-1", take))],
      ["she has nothing", await answerOf(() => loyalty(member(0)).adjust(T, "m-1", take))],
      ["her balance cannot be read", await answerOf(() => loyalty(member(null)).adjust(T, "m-1", take))],
      ["two tills spent them at once", await answerOf(() => loyalty(member(100, -10)).adjust(T, "m-1", take))],
      ["nothing wrong", await answerOf(() => loyalty(member(100, 50)).adjust(T, "m-1", take))],
    ]).toMatchSnapshot();
  });
});

describe("why a reward cannot be redeemed at the till", () => {
  const ITEMS = [{ serviceId: "otro-servicio", price: 2500, quantity: 1 }];
  const ask = { clientId: CLIENT, rewardId: "r-1", items: ITEMS, subtotalCents: 2500 };
  const till = (member: Row | null, reward: Row | null, program: Row = PROGRAM, over: Record<string, Row> = {}) =>
    emptyDb({
      loyaltyProgram: { findFirst: program },
      loyaltyMember: { findUnique: member, update: member ?? {} },
      loyaltyReward: { findFirst: reward, updateMany: { count: 1 } },
      ...over,
    });

  it("the quote, check by check", async () => {
    const quote = (db: any, args: Row = ask, unlocked = true) =>
      answerOf(() => loyalty(db, unlocked).previewSaleDiscount(T, args as any));
    expect([
      ["no client on the ticket", await quote(till(MEMBER, REWARD), { ...ask, clientId: null })],
      ["no programme", await quote(emptyDb())],
      ["the plan has no loyalty", await quote(till(MEMBER, REWARD), ask, false)],
      ["not a member", await quote(till(null, REWARD))],
      ["a reward switched off or of another salon", await quote(till(MEMBER, null))],
      ["a negative balance", await quote(till({ ...MEMBER, currentPoints: -30 }, REWARD))],
      ["a reward past its date", await quote(till(MEMBER, { ...REWARD, expiresAt: new Date("2020-01-01T00:00:00.000Z") }))],
      ["a reward used up", await quote(till(MEMBER, { ...REWARD, maxRedemptions: 5 }))],
      ["under the programme's minimum", await quote(till({ ...MEMBER, currentPoints: 150 }, REWARD, { ...PROGRAM, minPointsRedemption: 200 }))],
      ["not enough points for it", await quote(till({ ...MEMBER, currentPoints: 60 }, REWARD))],
      [
        "a free service that is not on the ticket",
        await quote(till(MEMBER, { ...REWARD, type: "free_service", freeServiceId: SERVICE, discountPercent: null })),
      ],
      ["nothing wrong", await quote(till(MEMBER, REWARD))],
    ]).toMatchSnapshot();
  });

  it("the sale: its last use taken, her points spent meanwhile", async () => {
    const sale = { ...ask, saleId: "s-1" };
    const spentMeanwhile = till(MEMBER, REWARD, PROGRAM, {
      loyaltyMember: { findUnique: (q: Row) => (q.where.id ? { currentPoints: 10 } : MEMBER) },
    });
    expect([
      [
        "another till took the last use",
        await answerOf(() =>
          loyalty(till(MEMBER, REWARD, PROGRAM, { loyaltyReward: { findFirst: REWARD, updateMany: { count: 0 } } })).redeemAtSale(T, sale as any),
        ),
      ],
      ["her points were spent meanwhile", await answerOf(() => loyalty(spentMeanwhile).redeemAtSale(T, sale as any))],
    ]).toMatchSnapshot();
  });

  it("what a reward takes off a ticket", () => {
    const svc = loyalty(emptyDb());
    const free = { ...REWARD, name: "Manicura gratis", type: "free_service", freeServiceId: SERVICE, discountPercent: null } as any;
    expect([
      ["a free service that is not on the ticket", answer(() => svc.discountFor(free, ITEMS, 2500))],
      ["a free service with no service", answer(() => svc.discountFor({ ...free, freeServiceId: null }, ITEMS, 2500))],
      ["a free service on the ticket", answer(() => svc.discountFor(free, [{ serviceId: SERVICE, price: 1800, quantity: 1 }], 2500))],
      ["a percent", answer(() => svc.discountFor(REWARD as any, ITEMS, 2500))],
    ]).toMatchSnapshot();
  });
});
