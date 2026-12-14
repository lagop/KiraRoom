/**
 * What the panel's two assistants say that no model wrote, word by word: the
 * fixed answers of the copilot and of the Ayuda assistant when a limit is
 * reached, the plan does not include them, or what was sent is not valid.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/copilot.es.json and help.es.json). This file was
 * written BEFORE that move and its snapshot was taken from the old code, so
 * the move cannot change a word without this failing.
 *
 * The answers given after a call to the model (it took too long, it failed,
 * it declined) need the whole service to reach; the two that are exported
 * are here, the rest were compared one by one when they were moved.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import { AssistantService, COPILOT_REFUSAL_REPLY } from "./assistant.service";
import { AssistantTierService, PANEL_AI_MONTHLY_CAP_MESSAGE } from "./assistant-tier.service";
import { SupportAssistantService } from "../help/support-assistant.service";
import { HelpController } from "../help/help.controller";
import { parsePageContext } from "../help/help.dto";

type Method = (...args: unknown[]) => unknown;

function on(service: { prototype: object }, fakes: Record<string, unknown>): Record<string, Method> {
  return Object.assign(Object.create(service.prototype), fakes) as Record<string, Method>;
}

/** What a refused request answers with: its message, or its whole body. */
async function refusal(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (err) {
    const e = err as { getResponse?: () => unknown; message: string };
    return e.getResponse ? e.getResponse() : e.message;
  }
  throw new Error("it was not refused");
}

const USER = { id: "user-1", tenantId: "tenant-1", role: "owner" };

describe("the fixed answers of the panel's assistants, word by word", () => {
  it("the copilot", async () => {
    expect(PANEL_AI_MONTHLY_CAP_MESSAGE).toMatchSnapshot("the month's AI is spent");
    expect(COPILOT_REFUSAL_REPLY).toMatchSnapshot("the model declined");

    const noPlan = on(AssistantTierService, { resolveTier: async () => "free" });
    expect(await refusal(() => noPlan.assertReadAccess("tenant-1"))).toMatchSnapshot("not in the plan");

    const day = on(AssistantTierService, {
      isOverCostCap: async () => false,
      dailyCap: async () => 30,
      dailyQuestionCap: async () => 30,
      releaseQuestion: async () => undefined,
      prisma: { copilotUsageDay: { upsert: async () => ({ messages: 31 }) } },
    });
    expect(await day.claimQuestion("tenant-1", new Date("2026-03-05T10:00:00.000Z"))).toMatchSnapshot(
      "the day's questions are spent",
    );

    const said: unknown[] = [];
    const fast = on(AssistantService, {
      withinUserRate: () => false,
      replyWithoutModel: async (_user: unknown, _dto: unknown, text: string) => {
        said.push(text);
      },
    });
    await fast.sendMessage(USER, { message: "hola" });
    expect(said).toMatchSnapshot("too many questions in a minute");
  });

  it("the Ayuda assistant", async () => {
    const support = on(SupportAssistantService, { withinLimits: async () => false });
    expect(await refusal(() => support.ask(USER, []))).toMatchSnapshot("no question");
    expect(await refusal(() => support.ask(USER, [{ role: "assistant", content: "Hola" }]))).toMatchSnapshot(
      "the last message is not hers",
    );
    expect(await support.ask(USER, [{ role: "user", content: "¿Cómo cobro?" }])).toMatchSnapshot(
      "too many questions in a row",
    );
    expect(await refusal(() => support.sendCase(USER, { subject: "", summary: "" }))).toMatchSnapshot(
      "a case with nothing written",
    );

    const controller = new HelpController({} as never);
    expect(await refusal(() => controller.article("no-existe"))).toMatchSnapshot("no such article");
    expect(await refusal(() => parsePageContext(42))).toMatchSnapshot("a screen that is not one");
  });
});
