/**
 * What the virtual receptionist and its channels say that no model wrote,
 * word by word: the fixed replies a salon's client gets, what the salon is
 * told when a conversation needs it, and why connecting a channel is refused.
 *
 * These texts were typed into the code; the Spanish ones are now read from
 * the catalogue (translations/locales/receptionist.es.json). This file was
 * written BEFORE that move and its snapshot was taken from the old code, so
 * the move cannot change a word without this failing. The English replies of
 * a salon set to English are in the snapshot too: they stay in the code and
 * must not change either.
 *
 * A change to the snapshot is a change to what a client or a salon reads.
 * Make it on purpose (`jest -u`) and read the diff.
 */
import { VirtualReceptionistService } from "./virtual-receptionist.service";
import { ChannelReceptionistService } from "./channels/channel-receptionist.service";
import { ChatDailyLimitException } from "./public-chat/public-chat-access.service";
import { ReceptionistInboxService } from "./inbox/receptionist-inbox.service";
import {
  BOT_TAKEN,
  ChannelConnectionsService,
  INSTAGRAM_TAKEN,
  PAGE_TAKEN,
} from "./services/channel-connections.service";

type Method = (...args: unknown[]) => unknown;

function on(service: { prototype: object }, fakes: Record<string, unknown> = {}): Record<string, Method> {
  const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };
  return Object.assign(Object.create(service.prototype), { logger: quiet, ...fakes }) as Record<string, Method>;
}

async function refusal(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (err) {
    const e = err as { getResponse?: () => unknown; message: string };
    return e.getResponse ? e.getResponse() : e.message;
  }
  throw new Error("it was not refused");
}

const SALONS = {
  "no salon": null,
  "spanish, with a phone": { name: "Salón Aurora", phone: "600 111 222", language: "es", subscriptionStatus: "active" },
  "spanish, no phone, no name": { name: "", phone: null, language: "es", subscriptionStatus: "active" },
  "english, with a phone": { name: "Aurora", phone: "600 111 222", language: "en", subscriptionStatus: "active" },
  "english, no phone": { name: "", phone: null, language: "en", subscriptionStatus: "active" },
};

describe("the fixed texts of the receptionist, word by word", () => {
  const receptionist = on(VirtualReceptionistService);

  for (const [name, salon] of Object.entries(SALONS)) {
    it(`what a client is told when it cannot answer: ${name}`, () => {
      expect({
        call: receptionist.callSalonSentence(salon),
        unavailable: receptionist.unavailableText(salon),
        notReady: receptionist.notReadyText(salon),
        technicalError: receptionist.technicalErrorText(salon),
      }).toMatchSnapshot();
    });

    it(`a booking in words: ${name}`, () => {
      const full = {
        service: "Corte y peinado",
        professional: "Marta",
        location: "Centro",
        date: "2026-11-10",
        time: "10:30",
      };
      expect([
        receptionist.bookedConfirmationText({ ...full, confirmed: true, confirmationEmailSent: true }, salon),
        receptionist.bookedConfirmationText({ ...full, confirmed: true, confirmationSmsSent: true }, salon),
        receptionist.bookedConfirmationText({ ...full, confirmed: false }, salon),
        receptionist.bookedConfirmationText({ service: "Corte", date: "mañana", confirmed: true }, salon),
        receptionist.bookedConfirmationText({ time: "10:30", confirmed: false, confirmationEmailSent: true }, salon),
        receptionist.bookedConfirmationText({ confirmed: true }, salon),
        receptionist.bookedConfirmationText({}, salon),
      ]).toMatchSnapshot();
    });
  }

  it("the apology of a channel that cannot answer", async () => {
    const withPhone = on(ChannelReceptionistService, {
      prisma: { tenant: { findUnique: async () => ({ phone: "600 111 222" }) } },
    });
    const noPhone = on(ChannelReceptionistService, { prisma: { tenant: { findUnique: async () => null } } });
    expect([await withPhone.apology("tenant-1"), await noPhone.apology("tenant-1")]).toMatchSnapshot();
  });

  it("the web chat's daily limit", () => {
    expect(new ChatDailyLimitException(40).getResponse()).toMatchSnapshot();
  });

  it("what the salon is told when a conversation needs it", async () => {
    const told = async (reason: string, conversation: object | null) => {
      const notices: Array<{ title: string; message: string }> = [];
      const inbox = on(ReceptionistInboxService, {
        prisma: {
          chatConversation: { findFirst: async () => conversation },
          user: { findMany: async () => [{ id: "owner", email: null, firstName: "Ana" }] },
        },
        notifications: {
          create: async (dto: { title: string; message: string }) => {
            notices.push({ title: dto.title, message: dto.message });
          },
        },
      });
      await inbox.notifyManagers("tenant-1", "conv-1", reason);
      return notices;
    };
    const named = { channel: "whatsapp", context: {}, client: { firstName: "Lucía", lastName: "Pérez" } };
    expect(await told("client_asked_person", named)).toMatchSnapshot("asked for a person, on WhatsApp");
    expect(await told("assistant_could_not_answer", { ...named, channel: "web" })).toMatchSnapshot(
      "the assistant could not answer, on the web chat",
    );
    expect(await told("client_asked_person", { channel: "otro", context: {}, client: null })).toMatchSnapshot(
      "nobody named, a channel without a name",
    );
    expect(await told("assistant_could_not_answer", null)).toMatchSnapshot("the conversation is gone");
  });

  it("why connecting a channel is refused", async () => {
    expect({ PAGE_TAKEN, BOT_TAKEN, INSTAGRAM_TAKEN }).toMatchSnapshot("already connected to another salon");

    const meta = (pending: unknown) =>
      on(ChannelConnectionsService, {
        metaRedirectUri: () => null,
        graph: { isConfigured: () => false },
        credentials: { read: async () => ({ metaPending: pending }), decrypt: () => null },
      });
    const soon = new Date(Date.now() + 60_000).toISOString();
    expect(await refusal(() => meta(null).startMetaLogin("tenant-1", "user-1"))).toMatchSnapshot("Meta not set up");
    expect(await refusal(() => meta(null).selectPage("tenant-1", "page-1"))).toMatchSnapshot("the choice expired");
    expect(
      await refusal(() => meta({ expiresAt: soon, pages: [] }).selectPage("tenant-1", "page-1")),
    ).toMatchSnapshot("a page that was not offered");
    expect(
      await refusal(() =>
        meta({ expiresAt: soon, pages: [{ id: "page-1", tokenEnc: "x" }] }).selectPage("tenant-1", "page-1"),
      ),
    ).toMatchSnapshot("a page whose permission cannot be read");

    const goodToken = "123456789:" + "A".repeat(35);
    const telegram = (fakes: Record<string, unknown>) =>
      on(ChannelConnectionsService, {
        apiBase: () => "https://api.example.test",
        credentials: { claim: async () => async () => undefined },
        ...fakes,
      });
    expect(await refusal(() => telegram({}).connectTelegram("tenant-1", "no es un token"))).toMatchSnapshot(
      "not a bot token",
    );
    expect(
      await refusal(() => telegram({ apiBase: () => null }).connectTelegram("tenant-1", goodToken)),
    ).toMatchSnapshot("Telegram not set up");
    expect(
      await refusal(() => telegram({ bot: { getMe: async () => ({ ok: false }) } }).connectTelegram("tenant-1", goodToken)),
    ).toMatchSnapshot("Telegram does not know the token");
    const bot = (description?: string) => ({
      getMe: async () => ({ ok: true, result: { is_bot: true, id: 1 } }),
      setWebhook: async () => ({ ok: false, description }),
    });
    expect(
      await refusal(() => telegram({ bot: bot("Bad Request: bad webhook") }).connectTelegram("tenant-1", goodToken)),
    ).toMatchSnapshot("Telegram refused the connection, with its reason");
    expect(await refusal(() => telegram({ bot: bot() }).connectTelegram("tenant-1", goodToken))).toMatchSnapshot(
      "Telegram refused the connection, no reason",
    );
  });
});
