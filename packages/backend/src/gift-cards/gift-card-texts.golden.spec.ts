/**
 * What gift cards answer with, word by word: the messages of their forms
 * (issuing a card, editing it, redeeming it, the list's filters) when
 * something is typed wrong, and the reasons issuing, selling, reactivating,
 * redeeming or refunding a card is refused. The till reads the same words
 * when a card pays a sale or takes a refund back.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/giftcard.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import { CreateGiftCardDto } from "./dto/create-gift-card.dto";
import { ListGiftCardsQueryDto } from "./dto/list-gift-cards-query.dto";
import { RedeemGiftCardDto } from "./dto/redeem-gift-card.dto";
import { UpdateGiftCardDto } from "./dto/update-gift-card.dto";
import { GiftCardsService } from "./gift-cards.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "no es una fecha",
  "quizá",
  -5,
  0,
  0.5,
  1.5,
  50,
  150,
  "150",
  "0",
  "1.5",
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
const CARD_ID = "3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b";
const PAYMENT = "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const LONG_AGO = new Date("2020-01-01T00:00:00.000Z");

const CARD: Row = {
  id: CARD_ID,
  tenantId: T,
  code: "A1B2C3D4E5F6",
  initialAmount: 5000,
  currentBalance: 5000,
  isActive: true,
  expiresAt: null,
  recipientEmail: null,
};

function giftCards(db: any): GiftCardsService {
  return new GiftCardsService(db, { sendEmail: async () => ({ success: true }) } as any);
}

describe("gift card forms, message by message", () => {
  const classes: Array<[string, new () => object]> = [
    ["CreateGiftCardDto", CreateGiftCardDto],
    ["UpdateGiftCardDto", UpdateGiftCardDto],
    ["RedeemGiftCardDto", RedeemGiftCardDto],
    ["ListGiftCardsQueryDto", ListGiftCardsQueryDto],
  ];

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }

  it("the list's filters, one by one", () => {
    expect([
      ["a page that is no number", messagesOf(ListGiftCardsQueryDto, [{ page: "dos" }])],
      ["page zero", messagesOf(ListGiftCardsQueryDto, [{ page: "0" }])],
      ["a limit that is no number", messagesOf(ListGiftCardsQueryDto, [{ limit: "muchas" }])],
      ["limit zero", messagesOf(ListGiftCardsQueryDto, [{ limit: "0" }])],
      ["a limit over the most", messagesOf(ListGiftCardsQueryDto, [{ limit: "101" }])],
      ["active that is neither yes nor no", messagesOf(ListGiftCardsQueryDto, [{ isActive: "quizá" }])],
      ["nothing wrong", messagesOf(ListGiftCardsQueryDto, [{ page: "2", limit: "100", isActive: "true" }])],
    ]).toMatchSnapshot();
  });
});

describe("why issuing or selling a card is refused", () => {
  const issue = (dto: Row, db: any = emptyDb()) => answerOf(() => giftCards(db).create(T, dto as any));

  it("from the panel", async () => {
    expect([
      ["an amount with half a cent", await issue({ initialAmount: 0.5 })],
      ["no amount", await issue({ initialAmount: 0 })],
      ["an amount that is no number", await issue({ initialAmount: "cincuenta" })],
      ["more than the most a card holds", await issue({ initialAmount: 1_000_001 })],
      ["a buyer of another salon", await issue({ initialAmount: 5000, purchasedById: "c-9" })],
      ["a recipient of another salon", await issue({ initialAmount: 5000, recipientId: "c-9" })],
      ["an expiry that is no date", await issue({ initialAmount: 5000, expiresAt: "pronto" })],
      ["an expiry day that does not exist", await issue({ initialAmount: 5000, expiresAt: "2030-02-30" })],
      ["an expiry already past", await issue({ initialAmount: 5000, expiresAt: "2020-01-01" })],
    ]).toMatchSnapshot();
  });

  it("at the till", async () => {
    const svc = giftCards(emptyDb());
    expect([
      ["no payment behind the sale", await answerOf(() => svc.sellInTx(emptyDb(), { tenantId: T, amountCents: 5000 } as any))],
      ["no amount", await answerOf(() => svc.sellInTx(emptyDb(), { tenantId: T, amountCents: 0, paymentId: PAYMENT }))],
      [
        "an expiry already past",
        await answerOf(() => svc.sellInTx(emptyDb(), { tenantId: T, amountCents: 5000, paymentId: PAYMENT, expiresOn: "2020-01-01" })),
      ],
    ]).toMatchSnapshot();
  });
});

describe("why reading or changing a card is refused", () => {
  const stored = (over: Row = {}) => emptyDb({ giftCard: { findFirst: { ...CARD, ...over } } });

  it("a card that is not this salon's", async () => {
    const svc = giftCards(emptyDb());
    expect([
      await answerOf(() => svc.findOne(T, CARD_ID)),
      await answerOf(() => svc.lookupByCode(T, "a1b2 c3d4-e5f6")),
      await answerOf(() => svc.update(T, CARD_ID, { isActive: false })),
      await answerOf(() => svc.remove(T, CARD_ID)),
    ]).toMatchSnapshot();
  });

  it("switching a card back on, a new expiry", async () => {
    const edit = (card: Row, dto: Row) => answerOf(() => giftCards(stored(card)).update(T, CARD_ID, dto as any));
    expect([
      ["a spent card", await edit({ isActive: false, currentBalance: 0 }, { isActive: true })],
      ["an expired card", await edit({ isActive: false, expiresAt: LONG_AGO }, { isActive: true })],
      ["an expiry that is no date", await edit({}, { expiresAt: "pronto" })],
      ["an expiry already past", await edit({}, { expiresAt: "2020-01-01" })],
      ["nothing wrong", await edit({ isActive: false }, { isActive: true, expiresAt: null })],
    ]).toMatchSnapshot();
  });
});

describe("why a card cannot pay", () => {
  const svc = giftCards(emptyDb());
  const pay = (db: any, input: Row = {}) =>
    answerOf(() => svc.redeemInTx(db, { tenantId: T, giftCardId: CARD_ID, amountCents: 2000, ...input } as any));
  const refused = (card: Row) => emptyDb({ giftCard: { findFirst: { ...CARD, ...card }, updateMany: { count: 0 } } });

  it("the amount, the code", async () => {
    expect([
      ["no amount", await pay(emptyDb(), { amountCents: 0 })],
      ["cents with decimals", await pay(emptyDb(), { amountCents: 10.5 })],
      ["more than the most a card holds", await pay(emptyDb(), { amountCents: 1_000_001 })],
      ["a code no card has", await pay(emptyDb(), { giftCardId: undefined, code: "zzzz" })],
      ["no code at all", await pay(emptyDb(), { giftCardId: undefined })],
      ["a card that is not this salon's", await pay(emptyDb())],
    ]).toMatchSnapshot();
  });

  it("the card as it stands", async () => {
    expect([
      ["no balance", await pay(refused({ currentBalance: 0 }))],
      ["expired", await pay(refused({ expiresAt: LONG_AGO }))],
      ["switched off", await pay(refused({ isActive: false }))],
      ["less than the amount", await pay(refused({ currentBalance: 1250 }))],
      ["it changed under the till", await pay(refused({}))],
      ["nothing wrong", await pay(emptyDb({ giftCard: { findFirst: CARD, updateMany: { count: 1 } } }))],
    ]).toMatchSnapshot();
  });

  it("the panel's own redeem", async () => {
    expect([
      [
        "a payment of another salon",
        await answerOf(() => giftCards(emptyDb()).redeem(T, { giftCardId: CARD_ID, amount: 2000, paymentId: PAYMENT })),
      ],
      ["a card of another salon", await answerOf(() => giftCards(emptyDb()).redeem(T, { giftCardId: CARD_ID, amount: 2000 }))],
      ["a spent card", await answerOf(() => giftCards(refused({ currentBalance: 0 })).redeem(T, { giftCardId: CARD_ID, amount: 2000 }))],
    ]).toMatchSnapshot();
  });
});

describe("why a refund cannot go back to a card", () => {
  const svc = giftCards(emptyDb());
  const giveBack = (db: any, input: Row = {}) =>
    answerOf(() =>
      svc.refundToCard(db, { tenantId: T, giftCardId: CARD_ID, amountCents: 2000, paymentId: PAYMENT, ...input } as any),
    );
  /** A card found and locked, that `paid` cents were taken from and `back` given back for this payment. */
  const locked = (card: Row | null, paid = 3000, back = 0) => {
    const db = emptyDb({
      giftCard: { findFirst: card ? { ...CARD, ...card } : null, update: { ...CARD, ...card } },
      giftCardTransaction: {
        groupBy: [
          { type: "applied", _sum: { amount: paid } },
          { type: "refunded", _sum: { amount: back } },
        ],
      },
    });
    return new Proxy(db, {
      get: (target, key) => (key === "$queryRaw" ? async () => [{ id: CARD_ID }] : target[key]),
    });
  };
  const unlocked = new Proxy(emptyDb(), {
    get: (target, key) => (key === "$queryRaw" ? async () => [] : target[key]),
  });

  it("each reason", async () => {
    expect([
      ["no amount", await giveBack(unlocked, { amountCents: 0 })],
      ["no payment named", await giveBack(unlocked, { paymentId: "" })],
      ["a card that is not this salon's", await giveBack(unlocked)],
      ["a card gone after the lock", await giveBack(locked(null))],
      ["a payment that took nothing from it", await giveBack(locked({}, 0, 0))],
      ["all of it given back before", await giveBack(locked({}, 3000, 3000))],
      ["more than the payment took", await giveBack(locked({}, 1550, 300))],
      ["an expired card", await giveBack(locked({ expiresAt: LONG_AGO }))],
      ["a card switched off with money on it", await giveBack(locked({ isActive: false }))],
      ["a card off because it was spent", await giveBack(locked({ isActive: false, currentBalance: 0 }))],
      ["nothing wrong", await giveBack(locked({}))],
    ]).toMatchSnapshot();
  });
});
