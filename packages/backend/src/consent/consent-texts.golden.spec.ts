/**
 * What the consent API answers with, word by word: why a signature, a
 * client's choice about promotions or the channels of her appointment
 * notices cannot be recorded, why a form cannot be saved or deleted, and
 * "not found".
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/consent.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * The wording a client accepts (the system forms, the boxes of the booking
 * page) is legal text kept as evidence with her choice. It stays in the code
 * and nothing in it may change: it is held here as well.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import {
  ClientNoticesDto,
  ConsentController,
  ConsentFormsController,
  MarketingChoiceDto,
  SalonWhatsAppChoiceDto,
} from "./consent.controller";
import * as dtos from "./consent.dto";
import { CONSENT_FORM_HAS_SIGNATURES, ConsentService } from "./consent.service";
import * as legal from "./marketing-consent";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(6000) + " ñ!",
  "boolean",
  "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e",
  -5,
  0,
  1.5,
  true,
  [],
  [{}],
  ["a"],
  Array.from({ length: 600 }, () => "a"),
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

/** What a call refuses with: the body of its exception. */
async function answerOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
    return "nothing refused";
  } catch (err) {
    const e = err as { getResponse?: () => unknown; message?: string };
    return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
  }
}

type Row = Record<string, any>;

/**
 * A database that holds nothing: every list is empty, every row missing,
 * every write does nothing. `over` says what a table answers instead (a
 * value, or a function of the query).
 */
function emptyDb(over: Record<string, Row> = {}): any {
  const db: any = new Proxy(
    {},
    {
      get(_target, table: string) {
        if (table === "then") return undefined;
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
const CLIENT = "11111111-1111-4111-8111-111111111111";
const FORM = "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const SERVICE = "3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b";
const req = (role = "owner"): any => ({ user: { id: "u1", tenantId: T, role }, headers: {}, socket: {} });
const service = (over: Record<string, Row> = {}) => new ConsentService(emptyDb(over), { hashIp: (ip: string) => `hash(${ip})` } as any);

describe("the sentences other files read by name", () => {
  it("say what they said", () => {
    expect({ CONSENT_FORM_HAS_SIGNATURES }).toMatchSnapshot();
  });
});

describe("the wording a client accepts: legal text, kept in the code", () => {
  it("has not changed", () => {
    expect({
      MARKETING_FORM_NAME: legal.MARKETING_FORM_NAME,
      WHATSAPP_MARKETING_FORM_NAME: legal.WHATSAPP_MARKETING_FORM_NAME,
      WHATSAPP_NOTICES_FORM_NAME: legal.WHATSAPP_NOTICES_FORM_NAME,
      BOOKING_EMAIL_REFUSAL_TEXT: legal.BOOKING_EMAIL_REFUSAL_TEXT,
      BOOKING_WHATSAPP_NOTICES_TEXT: legal.BOOKING_WHATSAPP_NOTICES_TEXT,
      BOOKING_WHATSAPP_PROMOTIONS_LABEL: legal.BOOKING_WHATSAPP_PROMOTIONS_LABEL,
      BOOKING_WHATSAPP_PROMOTIONS_NOTICE: legal.BOOKING_WHATSAPP_PROMOTIONS_NOTICE,
      BOOKING_WHATSAPP_PROMOTIONS_VERSION: legal.BOOKING_WHATSAPP_PROMOTIONS_VERSION,
      MARKETING_FIELDS: legal.MARKETING_FIELDS,
      WHATSAPP_MARKETING_FIELDS: legal.WHATSAPP_MARKETING_FIELDS,
      WHATSAPP_NOTICES_FIELDS: legal.WHATSAPP_NOTICES_FIELDS,
      forms: (["email", "whatsapp", "whatsapp_notices"] as const).map((c) => legal.marketingFormFor(c)),
      promotionsBox: ["Salón Aurora", "  ", "{salon} & <b>"].map((name) => legal.bookingWhatsAppPromotionsText(name)),
    }).toMatchSnapshot();
  });

  it("the description stored with a system form", async () => {
    const created: Row[] = [];
    const svc = service({ consentForm: { create: (args: Row) => (created.push(args.data), { id: FORM, ...args.data }) } });
    for (const channel of ["email", "whatsapp", "whatsapp_notices"] as const) {
      await (svc as any).ensureMarketingForm(T, channel);
    }
    expect(created.map((c) => [c.purpose, c.name, c.description])).toMatchSnapshot();
  });
});

describe("consent forms, message by message", () => {
  const classes = [
    ...(Object.entries(dtos).filter(([name, value]) => typeof value === "function" && /Dto$/.test(name)) as Array<
      [string, new () => object]
    >),
    ["MarketingChoiceDto", MarketingChoiceDto],
    ["SalonWhatsAppChoiceDto", SalonWhatsAppChoiceDto],
    ["ClientNoticesDto", ClientNoticesDto],
  ] as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.length).toBeGreaterThanOrEqual(8);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }
});

describe("why a form cannot be saved or deleted", () => {
  const fields = [{ id: "f_1", type: "boolean", label: "Acepto" }];
  const custom = { id: FORM, tenantId: T, purpose: "custom", isActive: true, version: 1, name: "Tinte", fields, serviceIds: [] };

  it("saving", async () => {
    const forms = (over: Record<string, Row> = {}) => new ConsentFormsController(service(over));
    expect([
      ["a service of another salon", await answerOf(() => forms().create(req(), { name: "Tinte", fields, serviceIds: [SERVICE] } as any))],
      ["no name", await answerOf(() => forms().create(req(), { fields } as any))],
      ["no fields", await answerOf(() => forms().create(req(), { name: "Tinte", fields: [] } as any))],
      ["edit: not there", await answerOf(() => forms().update(req(), FORM, { name: "Tinte" } as any))],
      [
        "edit: a system form",
        await answerOf(() => forms({ consentForm: { findFirst: { ...custom, purpose: "marketing" } } }).update(req(), FORM, {} as any)),
      ],
      [
        "edit: an old version",
        await answerOf(() => forms({ consentForm: { findFirst: { ...custom, isActive: false } } }).update(req(), FORM, {} as any)),
      ],
      [
        "edit: a service of another salon",
        await answerOf(() => forms({ consentForm: { findFirst: custom } }).update(req(), FORM, { serviceIds: [SERVICE] } as any)),
      ],
    ]).toMatchSnapshot();
  });

  it("deleting", async () => {
    const svc = (over: Row, signed = 0) => service({ consentForm: over, consent: { count: signed } });
    expect([
      ["not there", await answerOf(() => svc({}).deleteForm(T, FORM))],
      ["a system form", await answerOf(() => svc({ findFirst: { ...custom, purpose: "marketing_whatsapp" } }).deleteForm(T, FORM))],
      ["a form with signatures", await answerOf(() => svc({ findFirst: custom }, 3).deleteForm(T, FORM))],
    ]).toMatchSnapshot();
  });
});

describe("why a signature cannot be recorded", () => {
  const form = { id: FORM, tenantId: T, isActive: true, purpose: "custom", version: 2, fields: [{ id: "f_1" }] };
  const ana = { id: CLIENT, firstName: "Ana", lastName: "López" };
  const body = { formId: FORM, clientId: CLIENT, signatureName: "Ana López", responses: { f_1: true } };
  const sign = (over: Record<string, Row>, change: Row = {}) =>
    answerOf(() => new ConsentController(service(over)).sign({ ...body, ...change } as any, req("staff")));

  it("what the team member left out", async () => {
    expect([
      ["no client", await sign({}, { clientId: undefined })],
      ["no client, an empty one", await sign({}, { clientId: "" })],
      ["no name typed", await sign({}, { signatureName: undefined })],
      ["a name of spaces", await sign({}, { signatureName: "   " })],
    ]).toMatchSnapshot();
  });

  it("what the salon does not have", async () => {
    const found = { consentForm: { findUnique: form }, client: { findFirst: ana } };
    expect([
      ["the form is not there", await sign({})],
      ["the form is another salon's", await sign({ consentForm: { findUnique: { ...form, tenantId: "t2" } } })],
      ["an old version of the form", await sign({ consentForm: { findUnique: { ...form, isActive: false } } })],
      ["a system form", await sign({ consentForm: { findUnique: { ...form, purpose: "marketing" } } })],
      ["a name of one letter", await sign({ consentForm: { findUnique: form } }, { signatureName: "A" })],
      ["answers too large", await sign({ consentForm: { findUnique: form } }, { responses: { f_1: "x".repeat(60_000) } })],
      ["the client is not there", await sign({ consentForm: { findUnique: form } })],
      ["the appointment is not hers", await sign(found, { appointmentId: "apt-1" })],
      [
        "the service is not of the appointment",
        await sign({ ...found, appointment: { findFirst: { serviceId: "s1", services: [] } } }, { appointmentId: "apt-1", serviceId: "s2" }),
      ],
      ["the service is not there", await sign(found, { serviceId: SERVICE })],
      ["a consent to revoke that is not there", await answerOf(() => new ConsentController(service()).revoke(req(), FORM, {} as any))],
    ]).toMatchSnapshot();
  });
});

describe("why a client's choice about promotions cannot be recorded", () => {
  const controller = (over: Record<string, Row> = {}) => new ConsentController(service(over));

  it("by WhatsApp", async () => {
    expect([
      ["yes, not confirmed in person", await answerOf(() => controller().setClientWhatsAppMarketing(req(), CLIENT, { accepts: true } as any))],
      [
        "yes, confirmed as false",
        await answerOf(() => controller().setClientWhatsAppMarketing(req(), CLIENT, { accepts: true, confirmedInPerson: false } as any)),
      ],
      [
        "yes, a client that is not there",
        await answerOf(() => controller().setClientWhatsAppMarketing(req(), CLIENT, { accepts: true, confirmedInPerson: true } as any)),
      ],
      ["no, a client out of a professional's reach", await answerOf(() => controller().setClientWhatsAppMarketing(req("staff"), CLIENT, { accepts: false } as any))],
    ]).toMatchSnapshot();
  });

  it("by email", async () => {
    expect([
      ["the salon records a yes", await answerOf(() => controller().setClientEmailMarketing(req(), CLIENT, { accepts: true } as any))],
      ["the salon records nothing", await answerOf(() => controller().setClientEmailMarketing(req(), CLIENT, {} as any))],
      ["a no, a client that is not there", await answerOf(() => controller().setClientEmailMarketing(req(), CLIENT, { accepts: false } as any))],
      ["reading both choices of a client that is not there", await answerOf(() => controller().clientMarketing(req(), CLIENT))],
      [
        "recording a choice for a client that is not there",
        await answerOf(() => service().recordMarketingChoice({ tenantId: T, clientId: CLIENT, accepts: false })),
      ],
    ]).toMatchSnapshot();
  });
});

describe("why the channels of a client's appointment notices cannot be set", () => {
  const set = (over: Record<string, Row>, input: Row) =>
    answerOf(() => service(over).setClientNotices({ tenantId: T, clientId: CLIENT, changes: { whatsapp: true }, ...input } as any));
  const withPhone = { client: { findFirst: { phone: "+34600112233", email: "ana@salon.example" } } };

  it("each refusal, in the order it is checked", async () => {
    expect([
      ["read: a client that is not there", await answerOf(() => service().getClientNotices(T, CLIENT))],
      ["read: out of reach", await answerOf(() => new ConsentController(service()).clientNotices(req("staff"), CLIENT))],
      ["set: out of reach", await answerOf(() => new ConsentController(service()).setClientNotices(req(), CLIENT, { whatsapp: true } as any))],
      ["set: a client that is not there", await set({}, { recordedBy: "u1", clientAsked: true })],
      ["WhatsApp on from the panel, not confirmed she asked", await set(withPhone, { recordedBy: "u1" })],
      ["WhatsApp on, a client with no phone", await set({ client: { findFirst: { phone: "  " } } }, { recordedBy: "u1", clientAsked: true })],
      ["WhatsApp on, the salon has no WhatsApp connected", await set(withPhone, { recordedBy: "u1", clientAsked: true })],
      ["WhatsApp on from the booking page, no WhatsApp connected", await set(withPhone, { source: "booking" })],
    ]).toMatchSnapshot();
  });
});
