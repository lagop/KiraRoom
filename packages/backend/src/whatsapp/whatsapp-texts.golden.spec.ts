/**
 * What the salon reads about its WhatsApp, word by word: why a connection
 * with Meta is refused, why messages cannot be received, why a campaign's
 * text is not accepted, and why a campaign cannot be edited, sent, resumed
 * or was paused.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/whatsapp.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * What a client receives over WhatsApp (the templates Meta approved, the
 * receptionist's replies, the answer to a BAJA) is not here: those words
 * stay in the code.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import { compileBody, MAX_BODY_LENGTH } from "./campaigns/campaign-template";
import { accountLevelReason, DISCONNECTED_REASON, TOKEN_EXPIRED_REASON } from "./campaigns/meta-account-errors";
import * as campaignDtos from "./campaigns/whatsapp-campaigns.controller";
import { PLAN_REASON, WhatsAppCampaignsService } from "./campaigns/whatsapp-campaigns.service";
import * as connectionDtos from "./whatsapp.controller";
import { WHATSAPP_OAUTH_UNAVAILABLE } from "./whatsapp.controller";
import {
  CONNECT_ERRORS,
  RECEIVING_UNAVAILABLE,
  tokenExpiresSoon,
  WEBHOOK_OTHER_APP,
  webhookRefused,
  WHATSAPP_NUMBER_TAKEN,
  WhatsAppService,
} from "./whatsapp.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(1200) + " ñ!",
  "no es una fecha",
  -5,
  0,
  1000.12345,
  1e12,
  true,
  [],
  [{}],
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

/** What a call refuses with: the body of its exception, or what it returned. */
async function answer(run: () => unknown): Promise<unknown> {
  try {
    return await run();
  } catch (err) {
    const e = err as { getResponse?: () => unknown; message?: string };
    return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
  }
}

describe("WhatsApp forms, message by message", () => {
  const classes = Object.entries({ ...connectionDtos, ...campaignDtos }).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.map(([name]) => name).sort()).toEqual([
      "CreateWhatsAppCampaignDto",
      "ManualWhatsAppConnectDto",
      "RegisterWhatsAppNumberDto",
      "UpdateWhatsAppCampaignDto",
    ]);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }
});

describe("why a campaign's text is not accepted", () => {
  it("each rule of the message", () => {
    expect([
      compileBody(""),
      compileBody("   \r\n  "),
      compileBody("Hola {{nombre}} y {{ Nombre }}, vuelve"),
      compileBody("Hola {{apellido}}, vuelve"),
      compileBody("Hola {{nombre}}, usa {{codigo}} hoy"),
      compileBody("{{nombre}}, vuelve"),
      compileBody("Vuelve, {{nombre}}"),
      compileBody("a".repeat(MAX_BODY_LENGTH + 1)),
      compileBody("Hola {{nombre}}, " + "a".repeat(MAX_BODY_LENGTH + 30)),
      compileBody("Hola\n\n\nvuelve"),
      compileBody("Hola {{nombre}}, vuelve."),
    ]).toMatchSnapshot();
  });
});

describe("why a campaign is paused", () => {
  it("each account-level reason", () => {
    expect({
      DISCONNECTED_REASON,
      TOKEN_EXPIRED_REASON,
      PLAN_REASON,
      not_connected: accountLevelReason("not_connected"),
      meta_190: accountLevelReason("meta_190"),
      meta_0: accountLevelReason(0),
      meta_10: accountLevelReason("meta_10"),
      meta_200: accountLevelReason(200),
      meta_131005: accountLevelReason("meta_131005"),
      meta_131042: accountLevelReason("meta_131042"),
      meta_132015: accountLevelReason("meta_132015"),
      meta_132016: accountLevelReason("meta_132016"),
      meta_132001: accountLevelReason("meta_132001"),
      meta_368: accountLevelReason(368),
      meta_131031: accountLevelReason("meta_131031"),
      meta_131045: accountLevelReason("meta_131045"),
      meta_131048: accountLevelReason("meta_131048"),
      meta_133010: accountLevelReason("meta_133010"),
      oneClient: accountLevelReason("meta_131026"),
      nothing: accountLevelReason(null),
    }).toMatchSnapshot();
  });
});

describe("why a connection with Meta is refused", () => {
  it("the fixed explanations", () => {
    expect({
      WHATSAPP_OAUTH_UNAVAILABLE,
      WHATSAPP_NUMBER_TAKEN,
      CONNECT_ERRORS,
      WEBHOOK_OTHER_APP,
      RECEIVING_UNAVAILABLE,
      tokenExpiresSoon: tokenExpiresSoon(new Date("2026-12-20T12:00:00Z")),
      webhookRefused: webhookRefused("(#200) Permissions error"),
    }).toMatchSnapshot();
  });

  const ok = <T>(data: T) => ({ ok: true, data });
  const fail = (error: Record<string, unknown> | undefined) => ({ ok: false, error });

  function connection(opts: { meta?: Record<string, unknown>; env?: Record<string, string>; taken?: boolean } = {}) {
    let saved: Record<string, unknown> = {
      id: "c1",
      tenantId: "t1",
      wabaId: "111",
      phoneNumberId: "222",
      accessTokenEnc: "enc",
      refreshTokenEnc: null,
      isActive: true,
      webhookError: null,
      authErrorAt: null,
      authError: null,
    };
    const prisma = {
      whatsAppConnection: {
        findFirst: jest.fn(async () => (opts.taken ? { tenantId: "other" } : null)),
        upsert: jest.fn(async (args: { create: Record<string, unknown> }) => {
          saved = { ...saved, ...args.create };
          return saved;
        }),
        update: jest.fn(async (args: { data: Record<string, unknown> }) => {
          saved = { ...saved, ...args.data };
          return saved;
        }),
        updateMany: jest.fn(async () => ({ count: 1 })),
        findUnique: jest.fn(async () => saved),
        findMany: jest.fn(async () => []),
      },
    };
    const meta = {
      encryptToken: jest.fn(() => "enc"),
      decryptToken: jest.fn(() => "stored-token"),
      getPhoneNumber: jest.fn(async () => ok({ id: "222", display_phone_number: "+34 611 22 33 44", quality_rating: "GREEN" })),
      listPhoneNumbers: jest.fn(async () => ok({ data: [{ id: "222" }] })),
      debugToken: jest.fn(async () => ok({ data: { is_valid: true, expires_at: 0 } })),
      subscribeApp: jest.fn(async () => ok({ success: true })),
      listSubscribedApps: jest.fn(async () => ok({ data: [{ whatsapp_business_api_data: { id: "kira-app" } }] })),
      ...(opts.meta ?? {}),
    };
    const env: Record<string, string> = { META_APP_ID: "kira-app", ...(opts.env ?? {}) };
    const config = { get: jest.fn((k: string) => env[k]) };
    const templates = { submitStandardTemplates: jest.fn(async () => undefined) };
    const health = { whatsAppError: jest.fn(async () => true) };
    const s = new WhatsAppService(
      prisma as never,
      meta as never,
      config as never,
      {} as never,
      {} as never,
      templates as never,
      health as never,
    );
    (s as unknown as { logger: unknown }).logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    return { s, saved: () => saved };
  }

  const manual = { accessToken: "user-token", wabaId: "111", phoneNumberId: "222" };
  const refused = (meta: Record<string, unknown>) => answer(() => connection({ meta }).s.manualConnect("t1", manual));

  it("what Meta answers about the token, the number and the account", async () => {
    const soon = new Date("2026-12-20T12:00:00Z");
    jest.useFakeTimers().setSystemTime(new Date("2026-12-18T12:00:00Z"));
    try {
      expect([
        await refused({ getPhoneNumber: jest.fn(async () => fail({ network: true, message: "timeout" })) }),
        await refused({ getPhoneNumber: jest.fn(async () => fail(undefined)) }),
        await refused({ getPhoneNumber: jest.fn(async () => fail({ code: 190, message: "expired" })) }),
        await refused({ getPhoneNumber: jest.fn(async () => fail({ code: 10, message: "denied" })) }),
        await refused({ getPhoneNumber: jest.fn(async () => fail({ code: 100, message: "no such object" })) }),
        await refused({ listPhoneNumbers: jest.fn(async () => fail({ code: 803, message: "no such object" })) }),
        await refused({ listPhoneNumbers: jest.fn(async () => fail({ code: 4, message: "Application request limit reached" })) }),
        await refused({ listPhoneNumbers: jest.fn(async () => ok({ data: [{ id: "999" }] })) }),
        await refused({ debugToken: jest.fn(async () => ok({ data: { is_valid: false } })) }),
        await refused({
          debugToken: jest.fn(async () => ok({ data: { is_valid: true, expires_at: Math.floor(soon.getTime() / 1000) } })),
        }),
        await answer(() => connection({ taken: true }).s.manualConnect("t1", manual)),
      ]).toMatchSnapshot();
    } finally {
      jest.useRealTimers();
    }
  });

  it("why the salon's messages do not reach KiraRoom", async () => {
    const webhookError = async (meta: Record<string, unknown>) => {
      const c = connection({ meta });
      await c.s.manualConnect("t1", manual);
      return c.saved().webhookError;
    };
    expect([
      await webhookError({ subscribeApp: jest.fn(async () => fail({ network: true, message: "timeout" })) }),
      await webhookError({ subscribeApp: jest.fn(async () => fail({ code: 200, message: "(#200) Permissions error" })) }),
      await webhookError({ subscribeApp: jest.fn(async () => fail({ code: 200 })) }),
      await webhookError({ subscribeApp: jest.fn(async () => fail(undefined)) }),
      await webhookError({
        listSubscribedApps: jest.fn(async () => ok({ data: [{ whatsapp_business_api_data: { id: "another-app" } }] })),
      }),
      await webhookError({}),
    ]).toMatchSnapshot();
  });

  it("what the WhatsApp page says when the platform cannot receive", () => {
    expect([
      connection({ env: { META_APP_ID: "" } }).s.setupStatus(),
      connection({ env: { META_APP_SECRET: "secret", META_WEBHOOK_VERIFY_TOKEN: "a-random-secret" } }).s.setupStatus(),
    ]).toMatchSnapshot();
  });

  it("the access problem shown on a connection Meta refuses", async () => {
    const withProblem = async (authError: string | null) => {
      const c = connection();
      Object.assign(c.saved(), { authErrorAt: new Date("2026-12-01T10:00:00Z"), authError });
      return ((await c.s.getConnection("t1")) as { accessProblem: unknown }).accessProblem;
    };
    expect([await withProblem(null), await withProblem("meta_190"), await withProblem("meta_131042")]).toMatchSnapshot();
  });
});

describe("why a campaign is refused", () => {
  const ID = "3f2a9c1e-77b1-4c2d-9e10-aa55cc66dd77";
  /** 12:00 in Madrid on a Saturday: inside the sending hours. */
  const NOON = new Date("2026-10-10T10:00:00Z");

  type Row = Record<string, unknown>;
  const campaignRow = (over: Row = {}): Row => ({
    id: ID,
    tenantId: "t1",
    name: "Otoño",
    body: "Hola {{nombre}}, 20 % en mechas este mes.",
    templateId: "",
    templateStatus: "draft",
    status: "draft",
    scheduledAt: null,
    segmentFilter: {},
    ...over,
  });

  function setup(
    opts: { campaign?: Row; templates?: Row; connection?: Row | null; planIncludes?: boolean; resumed?: number; pending?: Row[] } = {},
  ) {
    const prisma = {
      whatsAppCampaign: {
        findFirst: jest.fn(async ({ where }: { where: Row }) =>
          opts.campaign && where.id === opts.campaign.id && where.tenantId === opts.campaign.tenantId ? opts.campaign : null,
        ),
        findMany: jest.fn(async () => (opts.campaign ? [opts.campaign] : [])),
        create: jest.fn(async ({ data }: { data: Row }) => ({ id: ID, ...data })),
        update: jest.fn(async ({ data }: { data: Row }) => ({ ...opts.campaign, ...data })),
        updateMany: jest.fn(async () => ({ count: opts.resumed ?? 1 })),
        delete: jest.fn(async () => ({})),
        findUnique: jest.fn(async () => ({ status: opts.campaign?.status ?? "sending" })),
      },
      whatsAppConnection: {
        findUnique: jest.fn(async () =>
          opts.connection === undefined ? { isActive: true, phoneNumberId: "pn1", tokenExpiresAt: null } : opts.connection,
        ),
      },
      whatsAppCampaignRecipient: {
        findMany: jest.fn(async () => opts.pending ?? []),
        createMany: jest.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
        update: jest.fn(async () => ({})),
        groupBy: jest.fn(async () => []),
      },
      client: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
      consent: { findMany: jest.fn(async () => []) },
    };
    const templates = {
      createTemplate: jest.fn(async () => ({ status: "PENDING" })),
      templateReview: jest.fn(async () => ({ status: "APPROVED" })),
      sendApprovedTemplate: jest.fn(async () => ({ sent: true, messageId: "wamid.1" })),
      deleteTemplate: jest.fn(async () => ({ deleted: true })),
      ...opts.templates,
    };
    const featureFlags = { isFeatureUnlocked: jest.fn(async () => opts.planIncludes ?? true) };
    const service = new WhatsAppCampaignsService(prisma as never, templates as never, featureFlags as never);
    (service as unknown as { logger: unknown }).logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    return { service, prisma };
  }

  it("a campaign that is not there, or not in the right state", async () => {
    expect([
      await answer(() => setup().service.get("t1", ID)),
      await answer(() => setup({ campaign: campaignRow({ status: "scheduled" }) }).service.update("t1", ID, { name: "x" })),
      await answer(() => setup({ campaign: campaignRow({ status: "sending" }) }).service.remove("t1", ID)),
      await answer(() => setup({ campaign: campaignRow({ status: "completed" }) }).service.cancel("t1", ID)),
      await answer(() => setup().service.create("t1", "u1", { name: "x", body: "{{nombre}}, vuelve" })),
      await answer(() => setup({ campaign: campaignRow() }).service.update("t1", ID, { body: "" })),
    ]).toMatchSnapshot();
  });

  it("a campaign that cannot be sent to review", async () => {
    const submit = (campaign: Row, templates?: Row) =>
      answer(() => setup({ campaign: campaignRow(campaign), templates }).service.submit("t1", ID));
    expect([
      await submit({ status: "scheduled" }),
      await submit({ scheduledAt: new Date("2020-01-01T10:00:00Z") }),
      await submit({ body: "Hola {{nombre}} {{nombre}}, vuelve" }),
      await submit({}, { createTemplate: jest.fn(async () => ({ error: "not_connected" })) }),
      await submit({}, { createTemplate: jest.fn(async () => ({ error: "Invalid parameter: el texto no cumple las normas" })) }),
      await submit(
        {},
        { createTemplate: jest.fn(async () => ({ error: accountLevelReason("meta_190") })) },
      ),
    ]).toMatchSnapshot();
  });

  it("a campaign that cannot be resumed", async () => {
    const paused = (over: Parameters<typeof setup>[0] = {}) =>
      setup({ campaign: campaignRow({ status: "paused", templateId: "kr_promo_x_1", lastError: "x", startedAt: NOON }), ...over });
    const review = (value: unknown) => ({ templateReview: jest.fn(async () => value) });
    expect([
      await answer(() => setup({ campaign: campaignRow({ status: "sending" }) }).service.resume("t1", ID)),
      await answer(() => paused({ planIncludes: false }).service.resume("t1", ID)),
      await answer(() => paused({ connection: null }).service.resume("t1", ID)),
      await answer(() => paused({ connection: { isActive: false, phoneNumberId: "pn1", tokenExpiresAt: null } }).service.resume("t1", ID)),
      await answer(() =>
        paused({ connection: { isActive: true, phoneNumberId: "pn1", tokenExpiresAt: new Date("2020-01-01T00:00:00Z") } }).service.resume("t1", ID),
      ),
      await answer(() =>
        paused({
          templates: {
            templateReview: jest.fn(async () => {
              throw new Error("Error validating access token");
            }),
          },
        }).service.resume("t1", ID),
      ),
      await answer(() => paused({ templates: review(null) }).service.resume("t1", ID)),
      await answer(() => paused({ templates: review({ status: "PAUSED" }) }).service.resume("t1", ID)),
      await answer(() => paused({ templates: review({ status: "DISABLED" }) }).service.resume("t1", ID)),
      await answer(() => paused({ templates: review({ status: "PENDING" }) }).service.resume("t1", ID)),
      await answer(() => paused({ templates: review({ status: "IN_APPEAL" }) }).service.resume("t1", ID)),
      await answer(() => paused({ resumed: 0 }).service.resume("t1", ID)),
    ]).toMatchSnapshot();
  });

  it("what the dispatcher writes on a campaign it stops", async () => {
    const written = (prisma: ReturnType<typeof setup>["prisma"]) =>
      [...prisma.whatsAppCampaign.update.mock.calls, ...(prisma.whatsAppCampaign.updateMany.mock.calls as unknown[][])]
        .map((call) => (call[0] as { data: Row }).data.lastError)
        .filter((text) => typeof text === "string");
    const due = (over: Row = {}) =>
      campaignRow({ status: "scheduled", templateId: "kr_promo_x_1", templateStatus: "APPROVED", tenant: { timezone: "Europe/Madrid" }, ...over });
    const sending = (over: Row = {}) => due({ status: "sending", startedAt: NOON, ...over });

    const nobody = setup({ campaign: due() });
    await nobody.service.startDue(NOON);
    const noPlanDue = setup({ campaign: due(), planIncludes: false });
    await noPlanDue.service.startDue(NOON);
    const noPlanSending = setup({ campaign: sending(), planIncludes: false });
    await noPlanSending.service.sendBatches(NOON);
    const pending = [{ id: "r1", campaignId: ID, clientId: "c1", phone: "+34600000001", status: "pending" }];
    const disconnected = setup({ campaign: sending(), connection: null, pending });
    await disconnected.service.sendBatches(NOON);
    const expired = setup({
      campaign: sending(),
      pending,
      connection: { isActive: true, phoneNumberId: "pn1", tokenExpiresAt: new Date(NOON.getTime() - 1000) },
    });
    await expired.service.sendBatches(NOON);

    expect({
      nobody: written(nobody.prisma),
      noPlanDue: written(noPlanDue.prisma),
      noPlanSending: written(noPlanSending.prisma),
      disconnected: written(disconnected.prisma),
      expired: written(expired.prisma),
    }).toMatchSnapshot();
  });
});
