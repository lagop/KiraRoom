import { BadRequestException } from "@nestjs/common";
import { validate } from "class-validator";
import { ChannelHealthService } from "../channel-health/channel-health.service";
import { MetaCloudApiClient } from "./meta-cloud-api.client";
import { RegisterWhatsAppNumberDto } from "./whatsapp.controller";
import { CONNECT_ERRORS, REGISTER_ERRORS, WhatsAppService } from "./whatsapp.service";

/**
 * A number added in Meta cannot send until it is registered with the Cloud
 * API with a PIN (error 133010, platform_type NOT_APPLICABLE). KiraRoom said
 * "Conectado" for it, and every notice failed. Every Graph call is mocked.
 */
const ok = <T>(data: T) => ({ ok: true, data });
const fail = (code: number, message = "error") => ({ ok: false, error: { code, message } });

function setup(opts: { platform?: string; register?: any; stored?: Record<string, unknown> } = {}) {
  let saved: any = {
    tenantId: "t1",
    wabaId: "111",
    phoneNumberId: "222",
    accessTokenEnc: "enc",
    isActive: true,
    authErrorAt: null,
    notRegisteredAt: null,
    ...opts.stored,
  };
  const prisma: any = {
    whatsAppConnection: {
      findFirst: jest.fn(async () => null),
      findUnique: jest.fn(async () => saved),
      upsert: jest.fn(async (a: any) => (saved = { ...saved, ...a.create })),
      update: jest.fn(async (a: any) => (saved = { ...saved, ...a.data })),
    },
  };
  const meta: any = {
    encryptToken: () => "enc",
    decryptToken: () => "stored-token",
    getPhoneNumber: jest.fn(async () => ok({ id: "222", display_phone_number: "+34 611 22 33 44", platform_type: opts.platform })),
    listPhoneNumbers: jest.fn(async () => ok({ data: [{ id: "222" }] })),
    debugToken: jest.fn(async () => null),
    subscribeApp: jest.fn(async () => ok({ success: true })),
    registerPhoneNumber: jest.fn(async () => opts.register ?? ok({ success: true })),
  };
  const health: any = { whatsAppError: jest.fn(async () => true) };
  const templates: any = { submitStandardTemplates: jest.fn(async () => undefined) };
  const s = new WhatsAppService(prisma, meta, { get: () => undefined } as any, {} as any, {} as any, templates, health);
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  (s as any).logger = logger;
  return { s, meta, health, logger, saved: () => saved };
}

const manual = { accessToken: "user-token", wabaId: "111", phoneNumberId: "222" };

describe("a number not registered with the Cloud API", () => {
  it("is told on connect; a registered one, or one Meta says nothing about, is not", async () => {
    expect((await setup({ platform: "NOT_APPLICABLE" }).s.manualConnect("t1", manual)).needsRegistration).toBe(true);
    expect((await setup({ platform: "CLOUD_API" }).s.manualConnect("t1", manual)).needsRegistration).toBe(false);
    expect((await setup({}).s.manualConnect("t1", manual)).needsRegistration).toBe(false);
  });

  it("'Comprobar de nuevo' sets and clears the mark, and keeps it when Meta does not say", async () => {
    const since = new Date("2026-12-01");
    expect((await setup({ platform: "NOT_APPLICABLE" }).s.checkConnection("t1")).needsRegistration).toBe(true);
    expect((await setup({ platform: "CLOUD_API", stored: { notRegisteredAt: since } }).s.checkConnection("t1")).needsRegistration).toBe(false);
    expect((await setup({ stored: { notRegisteredAt: since } }).s.checkConnection("t1")).needsRegistration).toBe(true);
  });

  it("a send refused for it marks the connection, not the token", async () => {
    for (const code of [133010, 131045]) {
      const updateMany = jest.fn(async () => ({ count: 1 }));
      const health = new ChannelHealthService({ whatsAppConnection: { updateMany } } as any);
      (health as any).logger = { warn: jest.fn(), error: jest.fn() };
      expect(await health.whatsAppError("t1", code)).toBe(true);
      expect(updateMany.mock.calls).toEqual([
        [{ where: { tenantId: "t1", notRegisteredAt: null }, data: { notRegisteredAt: expect.any(Date) } }],
      ]);
    }
  });
});

describe("registering the number", () => {
  it("sends the PIN to Meta and clears the mark; the PIN is neither stored, logged nor answered", async () => {
    const x = setup({ stored: { notRegisteredAt: new Date() } });
    const out = await x.s.registerNumber("t1", "493817");
    expect(x.meta.registerPhoneNumber).toHaveBeenCalledWith("stored-token", "222", "493817");
    expect(out.needsRegistration).toBe(false);
    expect(JSON.stringify([out, x.saved(), x.logger.log.mock.calls, x.logger.warn.mock.calls])).not.toContain("493817");
  });

  it.each([
    [133005, REGISTER_ERRORS.wrongPin],
    [133006, REGISTER_ERRORS.notVerified],
    [133016, REGISTER_ERRORS.tooManyTries],
    [133015, REGISTER_ERRORS.wait],
    [190, CONNECT_ERRORS.tokenInvalid],
  ])("Meta's error %p says what to do, and the mark stays", async (code, message) => {
    const x = setup({ register: fail(code), stored: { notRegisteredAt: new Date() } });
    const err = await x.s.registerNumber("t1", "493817").catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.message).toBe(message);
    expect(x.saved().notRegisteredAt).toBeInstanceOf(Date);
  });

  it("only six digits are accepted", async () => {
    const errors = async (pin: unknown) => (await validate(Object.assign(new RegisterWhatsAppNumberDto(), { pin }))).length;
    expect(await errors("493817")).toBe(0);
    for (const bad of ["12345", "1234567", "12a456", ""]) expect(await errors(bad)).toBe(1);
  });

  it("the client posts messaging_product and the pin to /{phone}/register", async () => {
    const fetchMock = jest.spyOn(global, "fetch" as any).mockResolvedValue({ ok: true, json: async () => ({ success: true }) } as any);
    try {
      const client = new MetaCloudApiClient({ get: () => undefined } as any, {} as any);
      expect((await client.registerPhoneNumber("tok", "222", "493817")).ok).toBe(true);
      const [url, init] = fetchMock.mock.calls[0] as any;
      expect(url).toMatch(/\/222\/register$/);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body)).toEqual({ messaging_product: "whatsapp", pin: "493817" });
    } finally {
      fetchMock.mockRestore();
    }
  });
});
