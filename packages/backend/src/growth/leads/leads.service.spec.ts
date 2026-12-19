import { LEAD_SERIES, nextLeadEmail } from "./lead-series";
import { leadToken, parseLeadToken } from "./lead-tokens";
import { LeadsService, MAX_CONFIRMATIONS_A_DAY, pagePath, summarizeLeads } from "./leads.service";

const SECRET = "test-only-signing-value";
const DAY = 86_400_000;
/** A Monday at noon in Madrid. */
const NOON = new Date("2027-01-11T11:00:00Z");
const after = (days: number) => new Date(NOON.getTime() + days * DAY);

type Row = Record<string, any>;

/** The conditions the service uses, over rows in memory. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k === "OR") return (v as Row[]).some((w) => matches(row, w));
    const value = row[k] ?? null;
    if (v === null || typeof v !== "object" || v instanceof Date) return value === v;
    if ("not" in v && value === v.not) return false;
    if ("gte" in v && !(value !== null && value >= v.gte)) return false;
    if ("lt" in v && !(value !== null && value < v.lt)) return false;
    return true;
  });
}

function setup(opts: { send?: (o: Row) => Row; users?: Row[]; founders?: number; env?: Row } = {}) {
  const leads: Row[] = [];
  const emails: Row[] = [];
  const outbox: Row[] = [];
  let n = 0;
  const prisma: any = {
    marketingLead: {
      findUnique: async ({ where }: any) => leads.find((l) => matches(l, where)) ?? null,
      upsert: async ({ where, create }: any) => {
        const found = leads.find((l) => matches(l, where));
        if (found) return found;
        const row = { id: `lead-${++n}`, confirmedAt: null, unsubscribedAt: null, unsubscribeReason: null, confirmationSentAt: null, signedUpAt: null, ...create };
        leads.push(row);
        return row;
      },
      update: async ({ where, data }: any) => Object.assign(leads.find((l) => matches(l, where))!, data),
      updateMany: async ({ where, data }: any) => {
        const hit = leads.filter((l) => matches(l, where));
        hit.forEach((l) => Object.assign(l, data));
        return { count: hit.length };
      },
      count: async ({ where }: any) => leads.filter((l) => matches(l, where)).length,
      findMany: async ({ where }: any) =>
        leads.filter((l) => matches(l, where)).map((l) => ({ ...l, emails: emails.filter((e) => e.leadId === l.id) })),
      deleteMany: async ({ where }: any) => {
        const gone = leads.filter((l) => matches(l, where));
        gone.forEach((l) => leads.splice(leads.indexOf(l), 1));
        return { count: gone.length };
      },
    },
    marketingLeadEmail: {
      create: async ({ data }: any) => {
        if (emails.some((e) => e.leadId === data.leadId && e.kind === data.kind)) throw Object.assign(new Error("dup"), { code: "P2002" });
        emails.push({ ...data });
      },
      deleteMany: async ({ where }: any) => {
        const gone = emails.filter((e) => matches(e, where));
        gone.forEach((e) => emails.splice(emails.indexOf(e), 1));
        return { count: gone.length };
      },
    },
    user: { findFirst: async ({ where }: any) => (opts.users ?? []).find((u) => u.email === where.email.equals) ?? null },
    tenant: { count: async () => opts.founders ?? 0 },
  };
  const email: any = {
    sendEmail: async (o: Row) => {
      const result = opts.send?.(o) ?? { success: true };
      if (result.success) outbox.push(o);
      return result;
    },
  };
  const env: Row = { JWT_SECRET: SECRET, API_BASE_URL: "https://api.example.test", ...opts.env };
  const service = new LeadsService(prisma, email, { get: (k: string) => env[k] } as any);
  const ask = (address = "ana@salon.es", now = NOON) =>
    service.request({ email: address, consent: true, page: "/guias/cierre-de-caja-salon/", source: "Instagram" }, "1.2.3.4", now);
  /** Asks and confirms. */
  const join = async (address = "ana@salon.es") => {
    await ask(address);
    const lead = leads.find((l) => l.email === address)!;
    await service.confirm(service.token("confirm", lead.id), NOON);
    return lead;
  };
  return { service, leads, emails, outbox, ask, join };
}

describe("the kit's form", () => {
  it("asks for confirmation first and sends the kit only after it", async () => {
    const s = setup();
    await s.ask("  Ana@Salon.es ");
    expect(s.leads[0]).toMatchObject({ email: "ana@salon.es", page: "/guias/cierre-de-caja-salon/", source: "instagram", consentIp: "1.2.3.4" });
    expect(s.outbox.map((o) => o.subject)).toEqual(["Confirma tu email y te mando el kit"]);
    const link = s.outbox[0].text.match(/https:\/\/kiraroom\.com\/kit-salon\/confirmar\/\?t=(\S+)/)!;
    // The address is nobody's business in a link.
    expect(link[0]).not.toContain("ana");

    await s.service.confirm(link[1], NOON);
    expect(s.leads[0].confirmedAt).toEqual(NOON);
    expect(s.outbox.map((o) => o.subject)).toEqual(["Confirma tu email y te mando el kit", "Aquí tienes tu kit"]);
    expect(s.outbox[1]).toMatchObject({ to: "ana@salon.es", fromName: "Orlando de KiraRoom", replyTo: "info@kiraroom.com" });
    expect(s.outbox[1].text).toContain("https://kiraroom.com/kit-salon/?utm_source=email");
    expect(s.outbox[1].headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("opening the confirmation twice sends one kit", async () => {
    const s = setup();
    const lead = await s.join();
    await s.service.confirm(s.service.token("confirm", lead.id), after(1));
    expect(s.outbox.filter((o) => o.subject === "Aquí tienes tu kit")).toHaveLength(1);
    expect(lead.confirmedAt).toEqual(NOON);
  });

  it("pressing the button again and again sends one confirmation an hour", async () => {
    const s = setup();
    await s.ask();
    await s.ask();
    await s.ask("ana@salon.es", new Date(NOON.getTime() + 30 * 60_000));
    expect(s.outbox).toHaveLength(1);
    await s.ask("ana@salon.es", new Date(NOON.getTime() + 61 * 60_000));
    expect(s.outbox).toHaveLength(2);
  });

  it("gives the kit again to who already confirmed, and answers the same", async () => {
    const s = setup();
    await s.join();
    await expect(s.ask("ana@salon.es", after(1))).resolves.toEqual({ ok: true });
    expect(s.outbox.map((o) => o.subject).filter((x) => x === "Aquí tienes tu kit")).toHaveLength(2);
  });

  it("refuses without the box ticked, and throwaway addresses", async () => {
    const s = setup();
    await expect(s.service.request({ email: "a@b.es", consent: false }, "")).rejects.toThrow("Marca la casilla");
    await expect(s.ask("x@mailinator.com")).rejects.toThrow("email habitual");
    expect(s.leads).toHaveLength(0);
  });

  it("stops writing to new addresses past the day's limit", async () => {
    const s = setup();
    for (let i = 0; i < MAX_CONFIRMATIONS_A_DAY + 5; i++) await s.ask(`a${i}@salon.es`);
    expect(s.outbox).toHaveLength(MAX_CONFIRMATIONS_A_DAY);
  });

  it("a confirmation that did not go out can be asked for again at once", async () => {
    let fail = true;
    const s = setup({ send: () => ({ success: !fail }) });
    await s.ask();
    fail = false;
    await s.ask();
    expect(s.outbox).toHaveLength(1);
  });
});

describe("the links of the kit's emails", () => {
  it("only open what they are for", async () => {
    const s = setup();
    await s.ask();
    const id = s.leads[0].id;
    await expect(s.service.confirm(s.service.token("unsubscribe", id))).rejects.toThrow("no es válido");
    await expect(s.service.unsubscribe(s.service.token("confirm", id))).rejects.toThrow("no es válido");
    await expect(s.service.confirm("nada")).rejects.toThrow("no es válido");
    expect(parseLeadToken("another-value", "confirm", leadToken(SECRET, "confirm", id))).toBeNull();
    expect(parseLeadToken(SECRET, "confirm", leadToken(SECRET, "confirm", id))).toBe(id);
  });

  it("who left stays out: an old confirmation link does not bring her back, asking again does", async () => {
    const s = setup();
    const lead = await s.join();
    await s.service.unsubscribe(s.service.token("unsubscribe", lead.id), after(1));
    await expect(s.service.confirm(s.service.token("confirm", lead.id), after(2))).rejects.toThrow();
    expect(await s.service.run(after(3))).toBe(0);

    await s.ask("ana@salon.es", after(4));
    await s.service.confirm(s.service.token("confirm", lead.id), after(4));
    expect(lead).toMatchObject({ unsubscribedAt: null, confirmedAt: after(4) });
  });

  it("never writes again to who marked an email as spam", async () => {
    const s = setup();
    const lead = await s.join();
    Object.assign(lead, { unsubscribedAt: after(1), unsubscribeReason: "complaint" });
    const sent = s.outbox.length;
    await s.ask("ana@salon.es", after(5));
    expect(s.outbox).toHaveLength(sent);
  });
});

describe("the series", () => {
  it("goes out on days 3, 7, 11 and 16 and then once a week, one each, and ends", async () => {
    const s = setup();
    await s.join();
    const days: number[] = [];
    for (let d = 1; d < 140; d++) if (await s.service.run(after(d))) days.push(d);
    expect(days.slice(0, 6)).toEqual([3, 7, 11, 16, 23, 30]);
    expect(days).toHaveLength(LEAD_SERIES.length - 1);
    expect(new Set(s.emails.map((e) => e.kind)).size).toBe(LEAD_SERIES.length);
    expect(s.outbox.map((o) => o.subject).slice(2, 6)).toEqual([
      "Haz esta cuenta con tus faltas",
      "Son las 23:00 y quieren reservar",
      "«Tengo a mis clientas en otro programa»",
      "¿Te lo monto?",
    ]);
  });

  it("the offer says the two prices", async () => {
    const s = setup();
    await s.join();
    for (let d = 1; d <= 16; d++) await s.service.run(after(d));
    expect(s.outbox.at(-1)!.text).toMatch(/Pro a 49\s€ al mes en vez de 79\s€/);
  });

  it("with no founder seats left the offer is skipped and the tips go on", async () => {
    const s = setup({ founders: 20 });
    await s.join();
    for (let d = 1; d <= 23; d++) await s.service.run(after(d));
    const subjects = s.outbox.map((o) => o.subject);
    expect(subjects).not.toContain("¿Te lo monto?");
    expect(subjects.at(-1)).toBe("Qué hacer cuando te cancelan a última hora");
  });

  it("stops when she signs up", async () => {
    const users: Row[] = [];
    const s = setup({ users });
    const lead = await s.join();
    users.push({ email: "ana@salon.es", createdAt: after(1) });
    expect(await s.service.run(after(3))).toBe(0);
    expect(lead.signedUpAt).toEqual(after(1));
  });

  it("only between nine and eight in the evening", async () => {
    const s = setup();
    await s.join();
    expect(await s.service.run(new Date("2027-01-15T07:30:00Z"))).toBe(0);
    expect(await s.service.run(new Date("2027-01-15T19:30:00Z"))).toBe(0);
    expect(await s.service.run(new Date("2027-01-15T08:30:00Z"))).toBe(1);
  });

  it("an email that failed is tried again, and one is never sent on top of another", async () => {
    let fail = false;
    const s = setup({ send: () => ({ success: !fail, error: "down" }) });
    const lead = await s.join();
    fail = true;
    expect(await s.service.run(after(3))).toBe(0);
    fail = false;
    expect(await s.service.run(after(8))).toBe(1);
    // Days 3 and 7 are both due: the second waits.
    expect(nextLeadEmail(lead.confirmedAt, s.emails as any, after(9))).toBeNull();
    expect(nextLeadEmail(lead.confirmedAt, s.emails as any, after(11))?.kind).toBe("bookings");
  });
});

describe("forgetting and counting", () => {
  it("deletes what was never confirmed and what left a year ago", async () => {
    const s = setup();
    const ago = (d: number) => new Date(Date.now() - d * DAY);
    s.leads.push(
      { id: "old", confirmedAt: null, consentAt: ago(31), unsubscribedAt: null },
      { id: "new", confirmedAt: null, consentAt: ago(2), unsubscribedAt: null },
      { id: "left", confirmedAt: ago(500), consentAt: ago(500), unsubscribedAt: ago(366) },
      { id: "in", confirmedAt: ago(500), consentAt: ago(500), unsubscribedAt: null },
    );
    expect(await s.service.forget()).toBe(2);
    expect(s.leads.map((l) => l.id)).toEqual(["new", "in"]);
  });

  it("the console's figures, by channel and page", () => {
    const row = (source: string | null, page: string | null, confirmed: boolean, signed = false) => ({
      source, page, confirmedAt: confirmed ? NOON : null, unsubscribedAt: null, signedUpAt: signed ? NOON : null,
    });
    expect(summarizeLeads([row("google", "/guias/a/", true, true), row("google", "/guias/a/", false), row(null, null, true)])).toEqual({
      total: 3, confirmed: 2, unsubscribed: 0, signedUp: 1,
      bySource: [
        { source: "google", total: 2, confirmed: 1, signedUp: 1 },
        { source: "directo", total: 1, confirmed: 1, signedUp: 0 },
      ],
      byPage: [{ page: "/guias/a/", total: 2, confirmed: 1 }, { page: "/", total: 1, confirmed: 1 }],
    });
  });

  it("keeps only the path of the page", () => {
    expect(pagePath("/guias/cierre/?email=ana@salon.es#x")).toBe("/guias/cierre/");
    expect(pagePath("https://otra.es/")).toBeNull();
    expect(pagePath(5)).toBeNull();
  });
});
