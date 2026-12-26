/**
 * What a salon reads about its own domain (Ajustes > Web), word by word: why
 * a domain cannot be stored or checked, and why the DNS check did not pass
 * (those reasons are saved on the domain and shown in the panel).
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/webdomain.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import * as customDomain from "./custom-domain";
import { checkDomainDns, DnsResolver } from "./custom-domain";
import { WebDomainService } from "./web-domain.service";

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

const DOMAIN = "reservas.misalon.com";
const TARGET = "app.kiraroom.net";
const PROOF = "abc123";

/** A resolver that answers what it is given and nothing else. */
function dns(answers: { txt?: string[][]; cname?: string[]; a?: Record<string, string[]> } = {}): DnsResolver {
  return {
    resolveTxt: async () => answers.txt ?? [],
    resolveCname: async () => answers.cname ?? [],
    resolve4: async (name: string) => answers.a?.[name] ?? [],
  };
}

type Row = Record<string, any>;

function service(rows: { tenant?: Row | null; domain?: Row | null }, resolver: DnsResolver = dns()) {
  const writes: Array<{ op: string; data: unknown }> = [];
  const prisma: any = {
    tenant: { findUnique: async () => rows.tenant ?? null },
    customDomain: {
      findFirst: async () => rows.domain ?? null,
      findMany: async () => [],
      update: (args: any) => {
        writes.push({ op: "update", data: args.data });
        return Promise.resolve({});
      },
      updateMany: (args: any) => {
        writes.push({ op: "updateMany", data: args.data });
        return Promise.resolve({ count: 1 });
      },
      upsert: async () => ({}),
      deleteMany: async () => ({ count: 0 }),
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  const config: any = { get: () => undefined };
  return { svc: new WebDomainService(prisma, config, resolver as any), writes };
}

/** What a check wrote as the reason, without its dates. */
const reasons = (writes: Array<{ op: string; data: any }>) =>
  writes.map((w) => ({ op: w.op, lastCheckError: w.data.lastCheckError }));

describe("what a salon reads about its own domain (golden, taken before the move to the catalogue)", () => {
  afterEach(() => jest.restoreAllMocks());

  it("the DNS check: every reason it does not pass", async () => {
    const expected = customDomain.txtRecordValue(PROOF);
    expect({
      noTxt: await checkDomainDns(dns(), DOMAIN, PROOF, TARGET),
      otherTxt: await checkDomainDns(dns({ txt: [["v=spf1 -all"]] }), DOMAIN, PROOF, TARGET),
      cnameElsewhere: await checkDomainDns(
        dns({ txt: [[expected]], cname: ["otro.ejemplo.com.", "mas.ejemplo.com"] }),
        DOMAIN,
        PROOF,
        TARGET,
      ),
      addressElsewhere: await checkDomainDns(
        dns({ txt: [[expected]], a: { [DOMAIN]: ["203.0.113.7", "203.0.113.8"], [TARGET]: ["198.51.100.1", "198.51.100.2"] } }),
        DOMAIN,
        PROOF,
        TARGET,
      ),
      addressElsewhereTargetUnknown: await checkDomainDns(
        dns({ txt: [[expected]], a: { [DOMAIN]: ["203.0.113.7"] } }),
        DOMAIN,
        PROOF,
        TARGET,
      ),
      pointsNowhere: await checkDomainDns(dns({ txt: [[expected]] }), DOMAIN, PROOF, TARGET),
    }).toMatchSnapshot();
  });

  it("storing or checking a domain is refused", async () => {
    const tenant = { slug: "ana" };
    expect({
      salonNotFound: await answerOf(() => service({ tenant: null }).svc.getStatus("t1")),
      notADomain: await answerOf(() => service({ tenant }).svc.setDomain("t1", "https://")),
      notText: await answerOf(() => service({ tenant }).svc.setDomain("t1", 42)),
      platformDomain: await answerOf(() => service({ tenant }).svc.setDomain("t1", "ana.kiraroom.net")),
      nothingToCheck: await answerOf(() => service({ tenant, domain: null }).svc.verify("t1")),
    }).toMatchSnapshot();
  });

  it("the reasons a check saves on the domain", async () => {
    const tenant = { slug: "ana" };
    const row = {
      id: "d1",
      tenantId: "t1",
      domain: DOMAIN,
      verificationToken: PROOF,
      verifiedAt: null,
      lastCheckedAt: null,
      lastCheckError: null,
    };

    // It passes: any other salon that had verified the same domain loses it.
    const passing = service(
      { tenant, domain: row },
      dns({ txt: [[customDomain.txtRecordValue(PROOF)]], cname: [TARGET] }),
    );
    await passing.svc.verify("t1");

    // It does not pass: the check's own reason is saved.
    const failing = service({ tenant, domain: row });
    await failing.svc.verify("t1");

    // It does not pass and the check gives no reason.
    jest.spyOn(customDomain, "checkDomainDns").mockResolvedValue({ ok: false });
    const silent = service({ tenant, domain: row });
    await silent.svc.verify("t1");

    expect({
      passing: reasons(passing.writes as any),
      failing: reasons(failing.writes as any),
      silent: reasons(silent.writes as any),
    }).toMatchSnapshot();
  });
});
