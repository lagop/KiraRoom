/**
 * What the Google and social-network connections answer with, word by word:
 * why each capability is not available, and a post that is not there.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/social.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import { SocialPlatform } from "@prisma/client";
import { SocialIntegrationsService, UNAVAILABLE } from "./social-integrations.service";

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

function service(post: { id: string } | null = null): SocialIntegrationsService {
  const prisma: any = {
    socialPost: { findFirst: async () => post },
    googleBusinessProfile: { findUnique: async () => null },
  };
  return new SocialIntegrationsService(prisma);
}

describe("what the social connections answer with (golden, taken before the move to the catalogue)", () => {
  it("why each capability is not available", () => {
    expect({
      googleBusinessApi: UNAVAILABLE.googleBusinessApi,
      oauth: Object.values(SocialPlatform).map((platform) => UNAVAILABLE.oauth(platform)),
      publish: UNAVAILABLE.publish,
    }).toMatchSnapshot();
  });

  it("connecting, syncing and publishing are refused; the Google profile says why", async () => {
    expect({
      connectGoogle: await answerOf(() => service().getOAuthUrl("t1", SocialPlatform.GOOGLE)),
      connectFacebook: await answerOf(() => service().getOAuthUrl("t1", SocialPlatform.FACEBOOK)),
      callbackInstagram: await answerOf(() => service().handleOAuthCallback("t1", SocialPlatform.INSTAGRAM, "code")),
      googleProfile: await service().getGoogleBusinessProfile("t1"),
      syncGoogle: await answerOf(() => service().syncGoogleBusinessProfile("t1")),
      googleReviews: await answerOf(() => service().getGoogleReviews("t1")),
      replyToGoogleReview: await answerOf(() => service().replyToGoogleReview("t1", "r1", "Gracias")),
      publish: await answerOf(() => service({ id: "p1" }).publishPost("t1", "p1")),
      publishMissingPost: await answerOf(() => service().publishPost("t1", "p1")),
    }).toMatchSnapshot();
  });
});
