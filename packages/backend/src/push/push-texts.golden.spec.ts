/**
 * What turning on the notices of a device is refused with, word by word.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/push.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * What a notice itself says (its title and its body, push-message.ts) stays
 * in the code and is held by push-message.spec.ts.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import { generateVAPIDKeys } from "web-push";
import { PushService } from "./push.service";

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

// A pair made for this run: push is "on" without any real setting.
const pair = generateVAPIDKeys();
const SETTINGS: Record<string, string> = { VAPID_PUBLIC_KEY: pair.publicKey, VAPID_PRIVATE_KEY: pair.privateKey };

function service(settings: Record<string, string> = SETTINGS): PushService {
  const prisma: any = {
    user: { findFirst: async () => ({ tokenVersion: 0 }) },
    pushSubscription: { upsert: async () => ({}), findFirst: async () => null, deleteMany: async () => ({ count: 0 }) },
  };
  return new PushService(prisma, { get: (k: string) => settings[k] } as any);
}

const OWNER = { id: "u-owner", tenantId: "t1", role: "owner" };
const DEVICE = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  keys: { p256dh: "p".repeat(8), auth: "a".repeat(8) },
};

describe("what turning on a device's notices is refused with (golden, taken before the move to the catalogue)", () => {
  it("push is off, a support session, a bad address, no session, no kind of notice chosen", async () => {
    expect({
      pushOff: await answerOf(() => service({}).subscribe(OWNER, DEVICE, "s1")),
      supportSession: await answerOf(() => service().subscribe({ ...OWNER, impersonatedBy: "saas-owner" }, DEVICE, "s1")),
      badAddress: await answerOf(() => service().subscribe(OWNER, { ...DEVICE, endpoint: "https://ejemplo.com/push" }, "s1")),
      noSession: await answerOf(() => service().subscribe(OWNER, DEVICE, null)),
      noKindChosen: await answerOf(() => service().subscribe(OWNER, { ...DEVICE, events: [] }, "s1")),
    }).toMatchSnapshot();
  });
});
