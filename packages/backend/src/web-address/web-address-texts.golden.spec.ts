/**
 * What a salon reads about its web address (kiraroom.net/<address>), word by
 * word: why an address cannot be used (signup and the console read those
 * reasons too) and why the once-only change is refused.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/webaddress.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import { WEB_ADDRESS_MESSAGES } from "./web-address-rules";
import { WEB_ADDRESS_ALREADY_CHANGED, WebAddressService } from "./web-address.service";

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

/** A salon at `ana`, and the addresses other salons hold. */
function service(opts: { changedAt?: Date | null; taken?: string[]; collide?: boolean } = {}) {
  const tenant: Row = { id: "t1", slug: "ana", slugChangedAt: opts.changedAt ?? null, slugRedirects: [] };
  const prisma: any = {
    tenant: {
      findUnique: async (args: any) => {
        if (args.where.id) return tenant;
        if (args.where.slug === tenant.slug) return { id: "t1" };
        return (opts.taken ?? []).includes(args.where.slug) ? { id: "t2" } : null;
      },
      updateMany: async () => {
        if (opts.collide) throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        return { count: 1 };
      },
      update: async () => ({}),
    },
    tenantSlugRedirect: { findFirst: async () => null, deleteMany: async () => ({}), create: async () => ({}) },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  return new WebAddressService(prisma, { record: async () => undefined } as any);
}

const OWNER = { id: "u-owner", role: "owner" };

describe("what a salon reads about its web address (golden, taken before the move to the catalogue)", () => {
  it("why an address cannot be used: the six reasons", () => {
    expect(WEB_ADDRESS_MESSAGES).toMatchSnapshot();
  });

  it("asking whether an address is free", async () => {
    const svc = service({ taken: ["lucia"] });
    expect({
      format: await svc.availability("Peluquería Lucía"),
      tooShort: await svc.availability("ab"),
      tooLong: await svc.availability("a".repeat(64)),
      reserved: await svc.availability("www"),
      platformWord: await svc.availability("kiraroom-madrid"),
      taken: await svc.availability("lucia"),
      free: await svc.availability("ana-sol"),
    }).toMatchSnapshot();
  });

  it("the once-only change is refused", async () => {
    expect({
      alreadyChangedText: WEB_ADDRESS_ALREADY_CHANGED,
      notTheOwner: await answerOf(() => service().change("t1", { id: "u-admin", role: "admin" }, "ana-sol")),
      supportSession: await answerOf(() =>
        service().change("t1", { ...OWNER, impersonatedBy: "saas-owner" }, "ana-sol"),
      ),
      alreadyChanged: await answerOf(() =>
        service({ changedAt: new Date("2026-11-01T10:00:00.000Z") }).change("t1", OWNER, "ana-sol"),
      ),
      sameAddress: await answerOf(() => service().change("t1", OWNER, " ANA ")),
      badShape: await answerOf(() => service().change("t1", OWNER, "ab")),
      taken: await answerOf(() => service({ taken: ["lucia"] }).change("t1", OWNER, "lucia")),
      takenMeanwhile: await answerOf(() => service({ collide: true }).change("t1", OWNER, "ana-sol")),
    }).toMatchSnapshot();
  });
});
