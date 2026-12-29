import { EmailService } from "../notifications/services/email.service";
import { FOUNDER_LETTERS, FounderLettersService, leftAt, RECOMMEND_MIN_BOOKINGS } from "./founder-letters.service";

const DAY = 86_400_000;
const NOON = new Date("2027-01-20T11:00:00Z");

function setup(opts: { tenant?: Record<string, any>; owner?: Record<string, any> | null; bookings?: number; result?: Record<string, any> } = {}) {
  const wheres: Record<string, any>[] = [];
  const claims: string[] = [];
  const sent: Record<string, any>[] = [];
  let due = "rescue_why";
  const prisma: any = {
    tenant: {
      findMany: async ({ where }: any) => {
        wheres.push(where);
        const kind = where.lifecycleEmails.none.kind;
        return kind === due && !claims.includes(kind) ? [{ id: "t1", name: "Salón Aurora", timezone: "Atlantic/Canary", trialEnd: new Date(NOON.getTime() - 6 * DAY), cancelledAt: null, ...opts.tenant }] : [];
      },
    },
    user: {
      findFirst: async () =>
        opts.owner === null ? null : { id: "u1", email: "ana@salon.es", firstName: "Ana", productTipsOptOutAt: null, ...opts.owner },
    },
    appointment: { count: async () => opts.bookings ?? 0 },
    tenantLifecycleEmail: {
      create: async ({ data }: any) => (claims.push(data.kind), { id: data.kind }),
      deleteMany: async ({ where }: any) => claims.splice(claims.indexOf(where.id), 1),
    },
  };
  const service = new FounderLettersService(
    prisma,
    { unsubscribeFor: () => ({ unsubscribeUrl: "https://app.example.test/baja", headers: {} }) } as any,
    { sendFounderLetter: async (d: any) => (sent.push(d), opts.result ?? { success: true }) } as any,
    { get: () => undefined } as any,
  );
  return { service, wheres, claims, sent, at: (kind: string) => (due = kind) };
}

describe("the founder's letters", () => {
  it("on a 14-day trial they go on days 19 and 45, and a month after paying", () => {
    expect(FOUNDER_LETTERS.map((l) => [l.kind, (l.since === "trialEnd" ? 14 : 0) + l.days])).toEqual([
      ["rescue_why", 19],
      ["rescue_return", 45],
      ["recommend", 30],
    ]);
  });

  it("looks only for salons that never paid, are still there and nobody asked to delete", async () => {
    const s = setup();
    await s.service.run(NOON);
    expect(s.wheres[0]).toMatchObject({
      firstPaidAt: null, stripeSubscriptionId: null, deletedAt: null, blockedAt: null,
      anonymizedAt: null, deletionRequestedAt: null, isInternal: false, courtesyPlan: null,
    });
    expect(s.wheres[0].OR[0].trialEnd.lte).toEqual(new Date(NOON.getTime() - 5 * DAY));
    expect(s.wheres[0].OR[1].cancelledAt.lte).toEqual(new Date(NOON.getTime() - 5 * DAY));
    expect(s.wheres[2]).toMatchObject({ stripeSubscriptionId: { not: null }, subscriptionStatus: "active" });
  });

  it("after a courtesy, the days count from the end of the courtesy and not from the old trial", async () => {
    const day = (n: number) => new Date(NOON.getTime() - n * DAY);
    expect(leftAt({ trialEnd: day(40), cancelledAt: day(6) })).toEqual(day(6));
    // Read-only when the margin ran out: she left when the trial ended.
    expect(leftAt({ trialEnd: day(9), cancelledAt: day(6) })).toEqual(day(9));
    const yesterday = setup({ tenant: { trialEnd: day(6), cancelledAt: day(1) } });
    expect(await yesterday.service.run(NOON)).toBe(0);
    const ago = setup({ tenant: { trialEnd: day(40), cancelledAt: day(6) } });
    expect(await ago.service.run(NOON)).toBe(1);
  });

  it("once per salon, by day on her clock", async () => {
    const s = setup();
    expect(await s.service.run(new Date("2027-01-20T08:30:00Z"))).toBe(0); // 08:30 in the Canaries
    expect(await s.service.run(NOON)).toBe(1);
    expect(await s.service.run(NOON)).toBe(0);
    expect(s.sent[0]).toMatchObject({ to: "ana@salon.es", kind: "rescue_why", tenantName: "Salón Aurora" });
  });

  it("not to who said no to tips, and tried again when it did not go out", async () => {
    expect(await setup({ owner: { productTipsOptOutAt: NOON } }).service.run(NOON)).toBe(0);
    const failed = setup({ result: { success: false, error: "down" } });
    await failed.service.run(NOON);
    expect(failed.claims).toEqual([]);
    const bounced = setup({ result: { success: false, skipped: true } });
    await bounced.service.run(NOON);
    expect(bounced.claims).toEqual(["rescue_why"]);
  });

  it("asks for a recommendation only where clients book online", async () => {
    const few = setup({ bookings: RECOMMEND_MIN_BOOKINGS - 1 });
    few.at("recommend");
    expect(await few.service.run(NOON)).toBe(0);
    const s = setup({ bookings: 37 });
    s.at("recommend");
    expect(await s.service.run(NOON)).toBe(1);
    expect(s.sent[0]).toMatchObject({ kind: "recommend", onlineBookings: 37 });
    expect(s.sent[0].recommendUrl).toMatch(/\/dashboard\/recomendar$/);
  });
});

describe("what they say", () => {
  function emails() {
    const out: Record<string, any>[] = [];
    const svc = Object.create(EmailService.prototype);
    svc.shouldSkipBouncedUser = async () => false;
    svc.sendEmail = async (o: any) => (out.push(o), { success: true });
    return { svc: svc as EmailService, out };
  }
  const base = { to: "ana@salon.es", firstName: "Ana", tenantName: "Salón <Aurora>", unsubscribeUrl: "https://app.example.test/baja", headers: {} };

  it("each with its subject, signed, answerable and with the way out", async () => {
    const { svc, out } = emails();
    for (const kind of ["rescue_why", "rescue_return", "recommend"] as const) {
      await svc.sendFounderLetter({ ...base, kind, onlineBookings: 37, recommendUrl: "https://app.example.test/dashboard/recomendar" });
    }
    expect(out.map((o) => o.subject)).toEqual([
      "¿Qué te faltó?",
      "Una semana más",
      "¿Conoces otro salón que siga con la agenda de papel?",
    ]);
    for (const o of out) {
      expect(o).toMatchObject({ replyTo: "info@kiraroom.com", fromName: "Orlando de KiraRoom" });
      expect(o.text).toContain("Hola, Ana:");
      expect(o.text).toContain("https://app.example.test/baja");
      expect(o.html).not.toContain("<Aurora>");
    }
    expect(out[0].html).toContain("1. No tuve tiempo de montarlo<br>2.");
    expect(out[2].text).toContain("37 veces");
  });

  it("the free month says how much and from whom", async () => {
    const { svc, out } = emails();
    const common = { to: "a@salon.es", otherSalon: "Salón B", monthCents: 4900, billingUrl: "https://app.example.test/dashboard/billing" };
    await svc.sendReferralReward({ ...common, kind: "referrer" });
    await svc.sendReferralReward({ ...common, kind: "referred" });
    expect(out[0].subject).toBe("Tienes un mes gratis en KiraRoom");
    expect(out[0].text).toMatch(/^Hola:\n\nSalón B se ha quedado con KiraRoom gracias a ti\. Te hemos apuntado 49,00\s€ de saldo/);
    expect(out[1].text).toContain("Viniste por recomendación de Salón B");
  });

  it("the T-3 notice shows what the trial did, and nothing when it did nothing", async () => {
    const { svc, out } = emails();
    const common = { to: "a@salon.es", tenantName: "Aurora", daysLeft: 3 as const, trialEnd: NOON, upgradeUrl: "https://app.example.test/dashboard/billing" };
    await svc.sendTrialExpiry({ ...common, figures: { appointments: 42, online: 9 } });
    await svc.sendTrialExpiry({ ...common, figures: { appointments: 1, online: 0 } });
    await svc.sendTrialExpiry({ ...common, figures: { appointments: 0, online: 0 } });
    expect(out[0].html).toContain("En tu prueba has gestionado 42 citas. 9 las reservaron tus clientas solas");
    expect(out[0].text).toContain("42 citas");
    expect(out[1].text).toContain("has gestionado 1 cita.");
    expect(out[2].text).not.toContain("En tu prueba");
  });
});
