/**
 * What reviews answer with, word by word: the messages of their forms
 * (moderating, the settings, the client's own answer) when something is
 * typed wrong, the reasons a review can be rejected for as the panel names
 * them, and what moderating, the settings, the WhatsApp template and the
 * public review link are refused with.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/review.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * The consent sentence of the review page stays in the code (it is page
 * content, kept with its version); it is held here as well.
 *
 * A change to the snapshot is a change to what a salon or its client reads.
 * Make it on purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import { PUBLISH_CONSENT_TEXT, REJECTION_REASON_LABEL } from "./review-rules";
import { ModerateReviewDto, ReviewsController, SubmitReviewDto, UpdateReviewSettingsDto } from "./reviews.controller";
import { ReviewsService } from "./reviews.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(2100) + " ñ!",
  "porque sí",
  "reject",
  "spam",
  -5,
  0,
  1.5,
  3,
  9,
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

const T = "t1";
const OWNER = { id: "u-owner", role: "owner" };
/** A made-up review link, written in two halves so no secret scanner reads it as a key. */
const TOKEN = ["abcdefghijklmnop", "qrstuvwxyz012345"].join("");
const LONG_AGO = new Date("2020-01-01T00:00:00.000Z");

const REVIEW: Row = {
  id: "rv-1",
  tenantId: T,
  clientId: "c-1",
  professionalId: null,
  appointmentId: null,
  status: "moderation",
  rating: 2,
  comment: "Regular",
  moderationReason: null,
  moderatedById: null,
  reviewToken: TOKEN,
  reviewTokenExpiresAt: null,
};

/** The service over a fake database; `meta` is what Meta answers to the template. */
function reviews(db: any, meta: Row = { name: "kr_review_request" }): ReviewsService {
  return new ReviewsService(
    db,
    { get: () => undefined } as any,
    { shouldSendNotification: async () => true } as any,
    { isConfigured: () => true, sendEmail: async () => ({ success: true }) } as any,
    { evaluate: async () => ({ unlocked: true, ctx: null }) } as any,
    { suppressedAmong: async () => new Set<string>() } as any,
    { record: async () => undefined } as any,
    { submitTemplate: async () => meta, standardStatus: async () => [] } as any,
  );
}

describe("review forms, message by message", () => {
  const classes: Array<[string, new () => object]> = [
    ["ModerateReviewDto", ModerateReviewDto],
    ["UpdateReviewSettingsDto", UpdateReviewSettingsDto],
    ["SubmitReviewDto", SubmitReviewDto],
  ];

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }

  it("rejecting needs one of the listed reasons", () => {
    expect([
      ["no reason", messagesOf(ModerateReviewDto, [{ action: "reject" }])],
      ["a reason of her own", messagesOf(ModerateReviewDto, [{ action: "reject", reason: "no me gusta" }])],
      ["a listed reason", messagesOf(ModerateReviewDto, [{ action: "reject", reason: "spam" }])],
      ["approving needs none", messagesOf(ModerateReviewDto, [{ action: "approve" }])],
    ]).toMatchSnapshot();
  });
});

describe("the reasons a review can be rejected for", () => {
  it("as the panel names them", () => {
    expect(REJECTION_REASON_LABEL).toMatchSnapshot();
  });

  it("on a rejected review, one by one", async () => {
    const rejectedFor = async (stored: string) => {
      const db = emptyDb({ review: { findFirst: REVIEW, update: { ...REVIEW, status: "rejected", moderationReason: stored } } });
      const named: any = await reviews(db).moderate(T, "rv-1", "reject", "spam", OWNER);
      return [stored, named.moderationReasonLabel];
    };
    expect([
      await rejectedFor("offensive"),
      await rejectedFor("personal_data"),
      await rejectedFor("off_topic"),
      await rejectedFor("spam"),
      await rejectedFor("legacy_unspecified"),
      await rejectedFor("otro motivo"),
    ]).toMatchSnapshot();
  });

  it("in the settings, for the panel and the public rules", async () => {
    const settings: any = await reviews(emptyDb()).getSettings(T);
    expect(settings.policy.rejectionReasons).toMatchSnapshot();
  });

  it("the consent box of the review page", () => {
    expect(PUBLISH_CONSENT_TEXT).toMatchSnapshot();
  });
});

describe("why the panel is refused", () => {
  it("moderating a review", async () => {
    const stored = (over: Row = {}) => emptyDb({ review: { findFirst: { ...REVIEW, ...over }, update: { ...REVIEW, ...over } } });
    const moderate = (db: any, action: "approve" | "reject", reason?: string) =>
      answerOf(() => reviews(db).moderate(T, "rv-1", action, reason, OWNER));
    expect([
      ["not this salon's", await moderate(emptyDb(), "approve")],
      ["not answered yet", await moderate(stored({ status: "pending" }), "approve")],
      ["rejecting with no reason", await moderate(stored(), "reject")],
      ["rejecting with a reason of her own", await moderate(stored(), "reject", "no me gusta")],
      ["rejecting for the old reason", await moderate(stored(), "reject", "legacy_unspecified")],
      ["nothing wrong: approving", await moderate(stored(), "approve")],
      ["nothing wrong: rejecting", await moderate(stored(), "reject", "off_topic")],
    ]).toMatchSnapshot();
  });

  it("a list filtered by a status that does not exist", () => {
    const controller = new ReviewsController(reviews(emptyDb()));
    const req = { user: { id: "u-owner", tenantId: T, role: "owner" } } as any;
    expect([
      answer(() => controller.list(req, undefined, undefined, "aprobada")),
      answer(() => typeof controller.list(req, "5", undefined, "published")),
    ]).toMatchSnapshot();
  });

  it("the Google link of the settings", async () => {
    const save = (input: Row) => answerOf(() => reviews(emptyDb()).updateSettings(T, input));
    expect([
      ["a Place ID that is none", await save({ googlePlaceId: "mi salón" })],
      ["a Place ID too short", await save({ googlePlaceId: "ChIJ" })],
      ["a link that is not Google's", await save({ googleWriteReviewUrl: "https://example.com/opina" })],
      ["a Google link, not of reviews", await save({ googleWriteReviewUrl: "https://www.google.es/search?q=salon" })],
      ["not a link", await save({ googleWriteReviewUrl: "g.page/r/abc" })],
      ["nothing wrong", await save({ googlePlaceId: " ChIJN1t_tDeuEmsRUsoyG83frY4 ", googleWriteReviewUrl: "https://g.page/r/abc/review" })],
      ["cleared", await save({ googlePlaceId: null, googleWriteReviewUrl: "" })],
    ]).toMatchSnapshot();
  });

  it("sending the WhatsApp template to Meta", async () => {
    const connected = emptyDb({ whatsAppConnection: { findUnique: { isActive: true, phoneNumberId: "123" } } });
    expect([
      ["WhatsApp not connected", await answerOf(() => reviews(emptyDb()).submitWhatsAppTemplate(T))],
      [
        "Meta says no",
        await answerOf(() => reviews(connected, { error: "Invalid parameter (100)" }).submitWhatsAppTemplate(T)),
      ],
      ["Meta says no, with no reason", await answerOf(() => reviews(connected, { error: undefined }).submitWhatsAppTemplate(T))],
      ["sent", await answerOf(() => reviews(connected).submitWhatsAppTemplate(T))],
    ]).toMatchSnapshot();
  });
});

describe("why the public review link is refused", () => {
  const link = (over: Row = {}, claimed = 1) =>
    emptyDb({ review: { findUnique: { ...REVIEW, status: "pending", rating: null, ...over }, updateMany: { count: claimed } } });
  const five = { rating: 5, comment: " Genial ", publishConsent: true };

  it("opening it", async () => {
    expect([
      ["a link cut short", await answerOf(() => reviews(emptyDb()).getPublic("abc"))],
      ["a link with other characters", await answerOf(() => reviews(emptyDb()).getPublic("abcdefghijklmnop/../x"))],
      ["no link", await answerOf(() => reviews(emptyDb()).getPublic(""))],
      ["a link nobody has", await answerOf(() => reviews(emptyDb()).getPublic(TOKEN))],
      ["past its date", await answerOf(() => reviews(link({ reviewTokenExpiresAt: LONG_AGO })).getPublic(TOKEN))],
      ["past its date, answered before", await answerOf(() => reviews(link({ status: "moderation", reviewTokenExpiresAt: LONG_AGO })).getPublic(TOKEN))],
      ["nothing wrong", await answerOf(() => reviews(link()).getPublic(TOKEN))],
    ]).toMatchSnapshot();
  });

  it("answering", async () => {
    expect([
      ["a link nobody has", await answerOf(() => reviews(emptyDb()).submit(TOKEN, five))],
      ["answered already", await answerOf(() => reviews(link({ status: "moderation" })).submit(TOKEN, five))],
      ["past its date", await answerOf(() => reviews(link({ reviewTokenExpiresAt: LONG_AGO })).submit(TOKEN, five))],
      ["nine stars", await answerOf(() => reviews(link()).submit(TOKEN, { rating: 9 }))],
      ["no stars", await answerOf(() => reviews(link()).submit(TOKEN, { rating: 0 }))],
      ["stars that are no number", await answerOf(() => reviews(link()).submit(TOKEN, { rating: "muchas" as any }))],
      ["two tabs at once", await answerOf(() => reviews(link({}, 0)).submit(TOKEN, five))],
      ["nothing wrong", await answerOf(() => reviews(link()).submit(TOKEN, five))],
    ]).toMatchSnapshot();
  });

  it("the Google click and the opt-out", async () => {
    expect([
      await answerOf(() => reviews(emptyDb()).recordGoogleClick("abc")),
      await answerOf(() => reviews(emptyDb()).optOut(TOKEN)),
    ]).toMatchSnapshot();
  });
});
