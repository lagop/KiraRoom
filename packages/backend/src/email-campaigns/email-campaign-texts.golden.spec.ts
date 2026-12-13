/**
 * What the email campaigns answer with, word by word: the messages of their
 * forms when something is typed wrong, the reasons a campaign cannot be
 * created, edited, scheduled, sent, archived or deleted, the reasons saved on
 * a campaign (or on one of its recipients) when a send stops, and what the
 * bono de emails and the unsubscribe link refuse with.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/emailcampaign.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./dto";
import { EmailCampaignSender } from "./email-campaign-sender.service";
import { EmailCampaignsService } from "./email-campaigns.service";
import { EmailPacksService } from "./email-packs.service";
import { capPauseReason, EmailQuotaService } from "./email-quota.service";
import { EmailUnsubscribeService } from "./email-unsubscribe.service";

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
  1000,
  true,
  [],
  [{}],
  [5],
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

/** What a function refuses with: the body of its exception. */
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
 * every write does nothing. `over` says what a table answers instead
 * (a value, or a function of the query).
 */
function emptyDb(over: Record<string, Row> = {}): any {
  const db: any = new Proxy(
    {},
    {
      get(_target, table: string) {
        if (table === "then") return undefined;
        if (table === "$queryRaw") return async () => [];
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

describe("campaign forms, message by message", () => {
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
});

describe("why a campaign is refused", () => {
  /** A salon with one campaign, as `campaign` says it is (null: it has none). */
  const world = (campaign: Row | null, over: Record<string, Row> = {}) =>
    emptyDb({ emailCampaign: { findFirst: campaign, ...(over.emailCampaign ?? {}) }, ...withoutCampaign(over) });
  const withoutCampaign = (over: Record<string, Row>) =>
    Object.fromEntries(Object.entries(over).filter(([table]) => table !== "emailCampaign"));
  const service = (db: any, configured = true) =>
    new EmailCampaignsService(
      db,
      { isConfigured: () => configured, isTrackingConfigured: () => false } as never,
      { suppressedAmong: async () => new Set<string>(), count: async () => 0 } as never,
      { kick: () => undefined } as never,
    );
  const row = (status: string, more: Row = {}): Row => ({
    id: "c1",
    tenantId: T,
    status,
    campaignType: "promotion",
    archivedAt: null,
    ...more,
  });
  const reengagement = (status: string, more: Row = {}) => row(status, { campaignType: "reengagement", ...more });
  const onePending = { emailCampaignRecipient: { count: 1 } };
  const content = { name: "Verano", subject: "Novedades", content: "<p>Hola</p>" };

  it("a campaign or a template that is not there", async () => {
    const none = service(world(null));
    expect([
      await answerOf(() => none.getCampaign(T, "c1")),
      await answerOf(() => none.getCampaignRecipients(T, "c1")),
      await answerOf(() => none.updateCampaign(T, "c1", {})),
      await answerOf(() => none.getTemplate(T, "tpl1")),
      await answerOf(() => none.deleteTemplate(T, "tpl1")),
    ]).toMatchSnapshot();
  });

  it("creating and editing", async () => {
    expect([
      await answerOf(() => service(world(null)).createCampaign(T, { ...content, campaignType: "reengagement" } as never)),
      await answerOf(() => service(world(row("scheduled"))).updateCampaign(T, "c1", { name: "x" })),
      await answerOf(() => service(world(row("sent"))).updateCampaign(T, "c1", { name: "x" })),
      await answerOf(() => service(world(row("draft"))).updateCampaign(T, "c1", { campaignType: "reengagement" } as never)),
      await answerOf(() => service(world(reengagement("draft"))).updateCampaign(T, "c1", { campaignType: "promotion" } as never)),
    ]).toMatchSnapshot();
  });

  it("deleting", async () => {
    expect([
      await answerOf(() => service(world(row("sending"))).deleteCampaign(T, "c1")),
      await answerOf(() => service(world(row("sent"))).deleteCampaign(T, "c1")),
      await answerOf(() => service(world(reengagement("active"))).deleteCampaign(T, "c1")),
      await answerOf(() => service(world(row("scheduled"))).deleteCampaign(T, "c1")),
      await answerOf(() => service(world(row("draft"), onePending)).deleteCampaign(T, "c1")),
    ]).toMatchSnapshot();
  });

  it("archiving", async () => {
    expect([
      await answerOf(() => service(world(row("sending"))).archiveCampaign(T, "c1")),
      await answerOf(() => service(world(row("scheduled"))).archiveCampaign(T, "c1")),
      await answerOf(() => service(world(reengagement("active"))).archiveCampaign(T, "c1")),
    ]).toMatchSnapshot();
  });

  it("scheduling and taking off the schedule", async () => {
    const tomorrow = new Date(Date.now() + 24 * 3600_000);
    expect([
      await answerOf(() => service(world(reengagement("draft"))).scheduleCampaign(T, "c1", tomorrow)),
      await answerOf(() => service(world(row("sent"))).scheduleCampaign(T, "c1", tomorrow)),
      await answerOf(() => service(world(row("draft"))).scheduleCampaign(T, "c1", new Date("2020-01-01T10:00:00Z"))),
      await answerOf(() => service(world(row("draft"))).scheduleCampaign(T, "c1", new Date("no es una fecha"))),
      await answerOf(() => service(world(row("draft"))).scheduleCampaign(T, "c1", tomorrow)),
      // Somebody else scheduled or sent it in between: the claim finds no draft.
      await answerOf(() => service(world(row("draft"), onePending)).scheduleCampaign(T, "c1", tomorrow)),
      await answerOf(() => service(world(row("draft"))).unscheduleCampaign(T, "c1")),
      await answerOf(() => service(world(row("scheduled"))).unscheduleCampaign(T, "c1")),
    ]).toMatchSnapshot();
  });

  it("sending now", async () => {
    expect([
      await answerOf(() => service(world(reengagement("draft"))).sendCampaignNow(T, "c1")),
      await answerOf(() => service(world(row("sent"))).sendCampaignNow(T, "c1")),
      await answerOf(() => service(world(row("draft")), false).sendCampaignNow(T, "c1")),
      await answerOf(() => service(world(row("draft"))).sendCampaignNow(T, "c1")),
      await answerOf(() => service(world(row("draft"), onePending)).sendCampaignNow(T, "c1")),
    ]).toMatchSnapshot();
  });

  it("sending to every client", async () => {
    expect([
      await answerOf(() => service(world(reengagement("draft"))).sendToAllClients(T, "c1")),
      await answerOf(() => service(world(row("sending"))).sendToAllClients(T, "c1")),
      await answerOf(() => service(world(row("draft")), false).sendToAllClients(T, "c1")),
      await answerOf(() => service(world(row("draft"))).sendToAllClients(T, "c1")),
      await answerOf(() => service(world(reengagement("draft"))).broadcastToAllClients(T, { ...content, campaignType: "reengagement" } as never)),
      await answerOf(() => service(world(null), false).broadcastToAllClients(T, { ...content, campaignType: "promotion", sendNow: true } as never)),
      await answerOf(() => service(world(null)).broadcastToAllClients(T, { ...content, campaignType: "promotion" } as never)),
    ]).toMatchSnapshot();
  });

  it("retrying the failed ones", async () => {
    const claims = { emailCampaign: { updateMany: { count: 1 } } };
    expect([
      await answerOf(() => service(world(row("draft"))).retryFailed(T, "c1")),
      await answerOf(() => service(world(row("sent")), false).retryFailed(T, "c1")),
      await answerOf(() => service(world(row("sent"))).retryFailed(T, "c1")),
      await answerOf(() => service(world(row("sent"), claims)).retryFailed(T, "c1")),
    ]).toMatchSnapshot();
  });

  it("its recipients", async () => {
    expect([
      await answerOf(() => service(world(reengagement("draft"))).addRecipients(T, "c1", ["cl1"])),
      await answerOf(() => service(world(row("sent"))).addRecipients(T, "c1", ["cl1"])),
      await answerOf(() => service(world(row("sending"))).removeRecipients(T, "c1", ["cl1"])),
    ]).toMatchSnapshot();
  });

  it("a re-engagement campaign", async () => {
    const dto = { ...content, inactiveDaysThreshold: 60, linkedPromotionId: "p-nada" };
    const claims = { emailCampaign: { updateMany: { count: 0 } } };
    expect([
      await answerOf(() => service(world(null)).createReengagementCampaign(T, dto as never)),
      await answerOf(() => service(world(row("draft"))).activateCampaign(T, "c1")),
      await answerOf(() => service(world(reengagement("active"))).activateCampaign(T, "c1")),
      await answerOf(() => service(world(reengagement("draft", { archivedAt: new Date() }))).activateCampaign(T, "c1")),
      await answerOf(() => service(world(reengagement("draft"))).deactivateCampaign(T, "c1")),
      await answerOf(() => service(world(row("active"))).deactivateCampaign(T, "c1")),
      await answerOf(() => service(world(reengagement("active"), claims)).deactivateCampaign(T, "c1")),
    ]).toMatchSnapshot();
  });
});

describe("why a campaign stopped, as its card says", () => {
  it("the month's emails are used up", () => {
    const plan = { cap: 2000, resetsOn: "2026-12-01" };
    const none = { cap: 0, resetsOn: "2027-01-01" };
    const neverPaid = { cap: 200, resetsOn: "2026-03-01", neverPaidCap: true };
    expect([
      capPauseReason(plan, false),
      capPauseReason(plan, true),
      capPauseReason(none, false),
      capPauseReason(none, true),
      capPauseReason(neverPaid, false),
      capPauseReason(neverPaid, true),
      capPauseReason({ cap: 15000, resetsOn: "2026-08-01" }, true),
    ]).toMatchSnapshot();
  });

  it("what the pause writes on the campaign", async () => {
    const written: Row[] = [];
    const db = emptyDb({ emailCampaign: { updateMany: (args: Row) => (written.push(args.data), { count: 1 }) } });
    const limits = { tenantId: T, month: "2026-11", cap: 5000, resetsOn: "2026-12-01" };
    const now = new Date("2026-11-20T10:00:00Z");
    await new EmailQuotaService(db, { marketingPack: () => null } as never).pause("c1", limits, now);
    await new EmailQuotaService(db, { marketingPack: () => ({ emails: 1000, priceCents: 900 }) } as never).pause("c1", limits, now);
    expect(written.map((w) => w.lastError)).toMatchSnapshot();
  });

  const sender = (db: any, suppressed: string[] = []) =>
    new EmailCampaignSender(
      db,
      { isConfigured: () => true } as never,
      { suppressedAmong: async () => new Set(suppressed) } as never,
      {} as never,
      { perMinute: 100 } as never,
      { limits: async () => ({ tenantId: T, month: "2026-11", cap: 2000, resetsOn: "2026-12-01" }) } as never,
    );
  const sending = {
    id: "c1",
    tenantId: T,
    subject: "Novedades",
    previewText: null,
    content: "<p>Hola</p>",
    replyTo: null,
    sentAt: null,
    tenant: { name: "Salón Aurora", email: null },
  };

  it("its time came and nobody was on the list", async () => {
    const written: Row[] = [];
    const db = emptyDb({
      emailCampaign: { findMany: [{ id: "c1" }], updateMany: (args: Row) => (written.push(args.data), { count: 1 }) },
    });
    await sender(db).startDue(new Date("2026-11-20T10:00:00Z"));
    expect(written).toMatchSnapshot();
  });

  it("it finished without emailing anyone", async () => {
    const written: Row[] = [];
    const db = emptyDb({ emailCampaign: { updateMany: (args: Row) => (written.push(args.data), { count: 1 }) } });
    await sender(db).sendBatch(sending, 10, new Date("2026-11-20T10:00:00Z"));
    expect(written.map((w) => w.lastError)).toMatchSnapshot();
  });

  it("a recipient on the suppression list", async () => {
    const written: Row[] = [];
    const db = emptyDb({
      emailCampaignRecipient: {
        findMany: [{ id: "r1", clientId: "cl1", email: "Ana@example.com", attempts: 0 }],
        update: (args: Row) => (written.push(args.data), {}),
      },
      client: { findMany: [{ id: "cl1", lastVisit: new Date("2026-10-01T10:00:00Z") }] },
    });
    await sender(db, ["ana@example.com"]).sendBatch(sending, 10, new Date("2026-11-20T10:00:00Z"));
    expect(written).toMatchSnapshot();
  });
});

describe("why the bono de emails cannot be bought", () => {
  const pack = { emails: 1000, priceCents: 900 };
  const packs = (parts: { pack?: unknown; stripe?: unknown; tenant?: Row | null }) =>
    new EmailPacksService(
      emptyDb({ tenant: { findUnique: parts.tenant ?? null } }),
      { marketingPack: () => parts.pack ?? null } as never,
      { client: () => parts.stripe ?? null, current: () => ({ secretKey: "sk_live_x", taxEnabled: false }) } as never,
      { get: () => undefined } as never,
    );
  const stripe = { checkout: { sessions: { create: async () => ({ id: "cs_1", url: null }) } } };
  const salon = { id: T, email: null, stripeCustomerId: null, stripeCustomerLivemode: null, isInternal: false };

  it("no bono, no payments, no salon, no payment page", async () => {
    expect([
      await answerOf(() => packs({}).createCheckout(T)),
      await answerOf(() => packs({ pack }).createCheckout(T)),
      await answerOf(() => packs({ pack, stripe }).createCheckout(T)),
      await answerOf(() => packs({ pack, stripe, tenant: salon }).createCheckout(T)),
    ]).toMatchSnapshot();
  });
});

describe("an unsubscribe link that is not valid", () => {
  const unsubscribes = (db: any) =>
    new EmailUnsubscribeService(
      db,
      { get: (name: string) => (name === "JWT_SECRET" ? "a-secret-for-this-spec-only" : undefined) } as never,
      { suppressedAmong: async () => new Set<string>(), suppress: async () => undefined } as never,
      {} as never,
    );

  it("a made-up link, a recipient that is gone, a client with no email", async () => {
    const svc = unsubscribes(emptyDb({ client: { findUnique: { id: "cl1", email: null, tenantId: T, tenant: { name: "Salón Aurora" } } } }));
    expect([
      await answerOf(() => svc.describe("inventado")),
      await answerOf(() => svc.unsubscribe("a.b.c")),
      await answerOf(() => svc.describe(svc.tokenFor({ kind: "r", id: "r-nada" }))),
      await answerOf(() => svc.unsubscribe(svc.tokenFor({ kind: "c", id: "cl1" }))),
    ]).toMatchSnapshot();
  });
});
