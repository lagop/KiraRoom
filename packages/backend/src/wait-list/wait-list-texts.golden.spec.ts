/**
 * What the wait list answers with, word by word: the messages of its forms
 * when something is typed wrong, the reasons an entry or a notice is refused,
 * why a notice did not go out through a channel, and what the public
 * "Ya no me interesa" link answers when it is not valid.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/waitlist.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * It also holds what a notice says to the client (email, SMS, WhatsApp) and
 * to the salon's managers. Those stay in the code; they are here because
 * they are written next to the sentences that moved.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as dtos from "./wait-list.dto";
import { WaitListService, parseDay, waitListLeaveToken } from "./wait-list.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "no es una fecha",
  "2026-11-08T10:00:00.000Z",
  "25:99",
  -5,
  0,
  1.5,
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

const T = "t1";
const ENTRY_ID = "11111111-2222-4333-8444-555555555555";
const SECRET = "golden-secret";
// 10:00 in Madrid on 2 Nov 2026.
const MORNING = new Date("2026-11-02T09:00:00.000Z");
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);

const ENV = {
  JWT_SECRET: SECRET,
  APP_BASE_URL: "https://app.example.test",
  FRONTEND_URL: undefined,
  SALON_SUBDOMAINS_READY: undefined,
  SALON_SUBDOMAIN_BASE: undefined,
  CUSTOM_DOMAINS_TLS_READY: undefined,
} as const;
const before: Record<string, string | undefined> = {};
function setEnv(values: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}
beforeAll(() => {
  for (const name of Object.keys(ENV)) before[name] = process.env[name];
  setEnv(ENV);
});
afterAll(() => setEnv(before));

interface World {
  /** The entry `own` finds; null: none. A list: what each successive read finds. */
  entry?: Row | null | Array<Row | null>;
  /** An open entry for the same client, service and professional. */
  duplicate?: boolean;
  client?: Row;
  clientFound?: boolean;
  service?: Row | null;
  professional?: Row | null;
  tenant?: Row | null;
  enabled?: boolean;
  emailConfigured?: boolean;
  smsConfigured?: boolean;
  emailResult?: Row | Error;
  smsResult?: Row | Error;
  whatsapp?: Row | Error;
  canSend?: Row | Error;
  allowed?: (channel: string) => boolean;
  matches?: Row[];
  now?: Date;
}

function entryRow(over: Row = {}, client: Row = {}): Row {
  return {
    id: ENTRY_ID,
    tenantId: T,
    clientId: "c1",
    serviceId: "s1",
    professionalId: null,
    status: "waiting",
    earliestDate: null,
    latestDate: null,
    updatedAt: new Date("2026-11-01T09:00:00.000Z"),
    notifiedAt: null,
    client: {
      id: "c1",
      firstName: "Ana",
      email: "ana@example.test",
      phone: "600111222",
      communicationPreferences: {},
      status: "active",
      ...client,
    },
    ...over,
  };
}

const orThrow = async (value: Row | Error) => {
  if (value instanceof Error) throw value;
  return value;
};

function world(w: World = {}) {
  const reads = Array.isArray(w.entry) ? [...w.entry] : null;
  const single = w.entry === undefined ? entryRow({}, w.client) : (w.entry as Row | null);
  const nextEntry = () => (reads ? (reads.length > 1 ? reads.shift()! : reads[0]) : single);
  const sent = { emails: [] as Row[], sms: [] as Row[], whatsapp: [] as Row[], notes: [] as Row[] };
  const prisma: any = {
    waitList: {
      findFirst: async ({ where }: any) => {
        if (where.clientId) return w.duplicate ? { id: "otra" } : null;
        const row = nextEntry();
        return row && where.tenantId === row.tenantId ? row : null;
      },
      findUnique: async ({ where }: any) => {
        const row = nextEntry();
        return row && row.id === where.id ? row : null;
      },
      findMany: async () => w.matches ?? [],
      create: async ({ data }: any) => ({ id: "new", ...data }),
      update: async ({ data }: any) => data,
      updateMany: async () => ({ count: 1 }),
      delete: async () => ({}),
    },
    tenant: {
      findUnique: async () =>
        w.tenant === null
          ? null
          : {
              name: "Salón Lucía",
              slug: "salon-lucia",
              country: "ES",
              phone: "910000000",
              timezone: "Europe/Madrid",
              customDomain: null,
              waitListAutoNotify: false,
              ...w.tenant,
            },
      update: async () => ({}),
    },
    client: { findFirst: async () => (w.clientFound === false ? null : { id: "c1" }) },
    service: {
      findFirst: async () =>
        w.service === null ? null : { id: "s1", name: "Corte", isOnlineBookable: true, isActive: true, ...w.service },
      findMany: async () => [],
    },
    professional: {
      findFirst: async () => (w.professional === null ? null : { id: "p1", firstName: "Lu", ...w.professional }),
      findMany: async () => [],
    },
    user: { findMany: async () => [{ id: "u-owner" }] },
    location: { findMany: async () => [] },
    professionalLocation: { findMany: async () => [] },
    $executeRaw: async () => 1,
  };
  prisma.$transaction = async (fn: any) => fn(prisma);
  const flags: any = { isFeatureUnlocked: async () => w.enabled ?? true };
  const notifications: any = {
    shouldSendNotification: async (_c: string, _t: string, channel: string) => (w.allowed ? w.allowed(channel) : true),
    create: async (note: Row) => {
      sent.notes.push({ title: note.title, message: note.message });
      return { id: "n1" };
    },
  };
  const email: any = {
    isConfigured: () => w.emailConfigured ?? false,
    sendEmail: async (mail: Row) => {
      sent.emails.push(mail);
      return orThrow(w.emailResult ?? { success: true });
    },
  };
  const sms: any = {
    isConfigured: () => w.smsConfigured ?? false,
    sendSms: async (message: Row) => {
      sent.sms.push(message);
      return orThrow(w.smsResult ?? { success: true });
    },
  };
  const whatsapp: any = {
    sendWaitlistSlot: async (_tenantId: string, args: Row) => {
      sent.whatsapp.push(args);
      return orThrow(w.whatsapp ?? { sent: false, reason: "not_connected" });
    },
    canSend: async () => orThrow(w.canSend ?? { ok: false, reason: "not_connected" }),
  };
  const service = new WaitListService(prisma, flags, notifications, email, sms, whatsapp);
  service.clock = () => w.now ?? MORNING;
  // The service logs what a provider answered; not what this file is about.
  (service as any).logger = { log: () => undefined, warn: () => undefined, error: () => undefined };
  return { service, sent };
}

describe("wait-list forms, message by message", () => {
  const classes = Object.entries(dtos).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.length).toBe(4);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }
});

describe("why the wait list refuses", () => {
  const base = { clientId: "c1", serviceId: "s1" };
  const add = (dto: Row, w: World = { entry: null }) => answerOf(() => world(w).service.add(T, { ...base, ...dto } as never));
  const update = (dto: Row, w: World = {}) => answerOf(() => world(w).service.update(T, ENTRY_ID, dto as never));
  const notify = (slot: Row = {}, w: World = {}) => answerOf(() => world(w).service.notify(T, ENTRY_ID, slot as never, "u1"));

  it("a day that is not one", () => {
    expect([
      answer(() => parseDay("2026-13-01", "Desde")),
      answer(() => parseDay("2026-02-30", "Hasta")),
      answer(() => parseDay("mañana", "Fecha del hueco")),
      answer(() => parseDay(undefined as never, "Desde")),
    ]).toMatchSnapshot();
  });

  it("a salon without the wait list in its plan", async () => {
    const off: World = { enabled: false };
    expect([
      await answerOf(() => world(off).service.list(T)),
      await add({}, off),
      await update({ notes: "x" }, off),
      await notify({}, off),
      await answerOf(() => world(off).service.remove(T, ENTRY_ID)),
      await answerOf(() => world(off).service.updateSettings(T, true)),
    ]).toMatchSnapshot();
  });

  it("a new entry", async () => {
    expect([
      await add({}, { entry: null, clientFound: false }),
      await add({}, { entry: null, service: null }),
      await add({ professionalId: "p-nadie" }, { entry: null, professional: null }),
      await add({ earliestDate: "2026-13-01" }),
      await add({ latestDate: "2026-02-30" }),
      await add({ earliestDate: "2026-10-01" }),
      await add({ latestDate: "2026-10-01" }),
      await add({ earliestDate: "2026-11-10", latestDate: "2026-11-05" }),
      await add({}, { entry: null, duplicate: true }),
      await add({ earliestDate: "2026-11-02", latestDate: "2026-11-20" }),
    ]).toMatchSnapshot();
  });

  it("a change to an entry", async () => {
    const closed = (over: Row = {}) => ({ entry: entryRow({ status: "cancelled", ...over }) });
    expect([
      await update({ notes: "x" }, { entry: null }),
      await update({ status: "notified" }),
      await update({ status: "expired" }),
      await update({ earliestDate: "2026-13-01" }),
      await update({ latestDate: "2026-02-30" }),
      await update({ earliestDate: "2026-10-01" }),
      await update({ latestDate: "2026-10-01" }),
      await update({ latestDate: "2026-11-05" }, { entry: entryRow({ earliestDate: D("2026-11-10") }) }),
      await update({ status: "waiting" }, closed({ latestDate: D("2026-10-20") })),
      await update({ status: "waiting" }, { ...closed(), duplicate: true }),
      await update({ status: "waiting" }, closed()),
      await answerOf(() => world({ entry: null }).service.remove(T, ENTRY_ID)),
    ]).toMatchSnapshot();
  });

  it("a notice (Avisar)", async () => {
    const open = entryRow();
    expect([
      await notify({}, { entry: null }),
      await notify({}, { entry: entryRow({ status: "fulfilled" }) }),
      await notify({}, { entry: entryRow({ latestDate: D("2026-10-20") }) }),
      await notify({}, { entry: entryRow({ updatedAt: new Date("2026-07-01T09:00:00.000Z") }) }),
      await notify({ date: "2026-13-01" }),
      await notify({ date: "2026-10-01" }),
      // Gone, or closed, between the check and the sending.
      await notify({}, { entry: [open, null] }),
      await notify({}, { entry: [open, entryRow({ status: "cancelled" })] }),
      await notify({}, { client: { status: "blocked" } }),
      await notify({}, { client: { status: "deleted" } }),
    ]).toMatchSnapshot();
  });

  it("the public link, when it is not valid", async () => {
    const good = waitListLeaveToken(ENTRY_ID, SECRET);
    const other = waitListLeaveToken(ENTRY_ID, "otro-secreto");
    expect([
      await answerOf(() => world().service.describeLeaveLink("no-es-un-enlace")),
      await answerOf(() => world().service.describeLeaveLink(other)),
      await answerOf(() => world({ entry: null }).service.describeLeaveLink(good)),
      await answerOf(() => world().service.leaveByToken("")),
      await answerOf(() => world({ entry: null }).service.leaveByToken(good)),
    ]).toMatchSnapshot();
  });

  it("the public link, when it is", async () => {
    const good = waitListLeaveToken(ENTRY_ID, SECRET);
    expect([
      await world().service.describeLeaveLink(good),
      await world({ entry: entryRow({ status: "fulfilled" }), tenant: null, service: null }).service.describeLeaveLink(good),
      await world().service.leaveByToken(good),
    ]).toMatchSnapshot();
  });
});

describe("why a notice did not go out", () => {
  const SLOT = { date: "2026-11-08", time: "10:30" };
  const notice = async (w: World = {}, slot: Row = SLOT) => {
    const { service, sent } = world(w);
    const out = await service.notify(T, ENTRY_ID, slot as never, "u1");
    return { out, sent };
  };
  const result = async (w: World = {}, slot: Row = SLOT) => (await notice(w, slot)).out;
  const everything: World = { emailConfigured: true, smsConfigured: true };

  it("WhatsApp, as the panel reads it before Avisar", async () => {
    const reasons: Array<Row | Error> = [
      { ok: true },
      { ok: false },
      { ok: false, reason: "not_connected" },
      { ok: false, reason: "template_pending" },
      { ok: false, reason: "meta_131026" },
      { ok: false, reason: "error: timeout" },
      { ok: false, reason: "otra_cosa" },
      new Error("boom"),
    ];
    const out: unknown[] = [];
    for (const canSend of reasons) out.push(await world({ canSend, emailConfigured: true }).service.channels(T));
    expect(out).toMatchSnapshot();
  });

  it("nothing is set up", async () => {
    expect(await result()).toMatchSnapshot();
  });

  it("the client has no email and no phone", async () => {
    expect(await result({ ...everything, client: { email: "wizard-1@placeholder.local", phone: null } })).toMatchSnapshot();
  });

  it("the client wants none of it", async () => {
    expect([
      await result({ ...everything, allowed: () => false }),
      await result({ ...everything, client: { communicationPreferences: { email: false, whatsapp: false, sms: false } } }),
    ]).toMatchSnapshot();
  });

  it("the providers fail", async () => {
    expect([
      await result({
        ...everything,
        emailResult: { success: false, error: "provider 422" },
        smsResult: { success: false, error: "provider 500" },
        whatsapp: { sent: false, reason: "meta_131026" },
      }),
      await result({
        ...everything,
        emailResult: new Error("email down"),
        smsResult: new Error("sms down"),
        whatsapp: new Error("whatsapp down"),
      }),
    ]).toMatchSnapshot();
  });

  it("WhatsApp cannot, for each reason", async () => {
    const out: unknown[] = [];
    for (const whatsapp of [
      { sent: false },
      { sent: false, reason: "not_connected" },
      { sent: false, reason: "template_pending" },
      { sent: false, reason: "meta_470" },
      { sent: false, reason: "error" },
      { sent: false, reason: "otra_cosa" },
    ]) {
      out.push((await result({ whatsapp })).channels.find((c) => c.channel === "whatsapp"));
    }
    expect(out).toMatchSnapshot();
  });

  it("it went out: by which channels", async () => {
    expect([
      await result({ emailConfigured: true }),
      await result({ smsConfigured: true }),
      await result({ whatsapp: { sent: true } }),
      await result({ ...everything }),
      await result({ ...everything, whatsapp: { sent: true } }),
    ]).toMatchSnapshot();
  });

  it("what the client receives (stays in the code)", async () => {
    expect([
      (await notice({ ...everything, whatsapp: { sent: true } })).sent,
      (await notice({ ...everything }, { ...SLOT, professionalId: "p1" })).sent,
      (await notice({ ...everything }, {})).sent,
      (await notice({ ...everything, service: { isOnlineBookable: false } })).sent,
      (await notice({ ...everything, service: { isOnlineBookable: false }, tenant: { phone: " " } })).sent,
      (await notice({ ...everything, tenant: null, service: null })).sent,
    ]).toMatchSnapshot();
  });

  it("what the client receives without a signing secret (stays in the code)", async () => {
    setEnv({ JWT_SECRET: undefined });
    try {
      expect((await notice({ ...everything })).sent).toMatchSnapshot();
    } finally {
      setEnv({ JWT_SECRET: SECRET });
    }
  });
});

describe("what the salon's managers are told about a freed slot (stays in the code)", () => {
  const freed = async (w: World, count = 1) => {
    const matches = Array.from({ length: count }, (_x, i) => entryRow({ id: `w${i}`, clientId: `c${i}` }));
    const { service, sent } = world({ ...w, matches });
    await service.onAppointmentCancelled({ tenantId: T, serviceId: "s1", professionalId: null, date: D("2026-11-08"), time: "10:30" });
    return sent.notes;
  };

  it("by hand, at night, and when nobody could be reached", async () => {
    expect([
      await freed({}),
      await freed({}, 3),
      await freed({ service: null }),
      await freed({ tenant: { waitListAutoNotify: true }, now: new Date("2026-11-02T22:30:00.000Z") }, 2),
      await freed({ tenant: { waitListAutoNotify: true } }),
      await freed({ tenant: { waitListAutoNotify: true }, emailConfigured: true, client: { email: null, phone: null } }),
    ]).toMatchSnapshot();
  });
});
