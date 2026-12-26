import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../../common/prisma/prisma.service";
import { runUnscoped } from "../../common/tenancy/tenant.context";
import { usagePeriod } from "../../common/telemetry/llm-usage.service";
import { rowCostUsd } from "../../platform/ai-spend";
import { LLMService } from "../../virtual-receptionist/services/llm.service";
import { PLATFORM_TENANT_WHERE } from "../platform-tenant";
import type { BriefingFacts } from "./owner-briefing-data.service";
import type { BriefingSignal } from "./briefing-signals";
import {
  BRIEFING_SYSTEM_PROMPT,
  briefingFrom,
  briefingFromRules,
  briefingPrompt,
  candidatesFor,
  WRITE_BRIEFING_TOOL,
  type WrittenBriefing,
} from "./briefing-writer";

/**
 * What the briefing may spend in a month (UTC). Its calls are recorded on
 * the Platform account, so anything else spent there counts too. Past it,
 * the briefing goes out with the template texts.
 */
export const BRIEFING_MONTHLY_CAP_USD = 2;
const TIMEOUT_MS = 60_000;

/** Turns the day's signals into the briefing. Never throws: without the model, the templates. */
@Injectable()
export class OwnerBriefingWriterService {
  private readonly logger = new Logger(OwnerBriefingWriterService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LLMService,
  ) {}

  async write(facts: BriefingFacts, signals: BriefingSignal[], now: Date = new Date()): Promise<WrittenBriefing> {
    const rules = briefingFromRules(signals);
    // Nothing to propose: nothing to ask.
    if (signals.length === 0) return rules;
    try {
      const platformId = await this.accountWithBudget(now);
      if (!platformId) return rules;
      return (await this.ask(platformId, facts, signals)) ?? rules;
    } catch (err) {
      this.logger.warn(`Briefing written from templates: ${(err as Error)?.message ?? err}`);
      return rules;
    }
  }

  /** The Platform account the calls are recorded on, or null when there is none or its month is spent. */
  private async accountWithBudget(now: Date): Promise<string | null> {
    return runUnscoped(async () => {
      const platform = await this.prisma.tenant.findFirst({ where: PLATFORM_TENANT_WHERE, select: { id: true } });
      if (!platform) {
        this.logger.warn("Briefing without AI: no Platform account to record the usage on");
        return null;
      }
      const usage = await this.prisma.tenantLlmUsage.findMany({ where: { tenantId: platform.id, period: usagePeriod(now) } });
      const spent = usage.reduce(
        (sum, u) =>
          sum +
          (rowCostUsd({
            tenantId: u.tenantId,
            model: u.model,
            calls: u.calls,
            inputTokens: Number(u.inputTokens),
            outputTokens: Number(u.outputTokens),
            cachedInputTokens: Number(u.cachedInputTokens),
            cacheWriteTokens: Number(u.cacheWriteTokens),
          }) ?? 0),
        0,
      );
      if (spent >= BRIEFING_MONTHLY_CAP_USD) {
        this.logger.warn(`Briefing without AI: ${spent.toFixed(2)} USD spent this month, cap ${BRIEFING_MONTHLY_CAP_USD}`);
        return null;
      }
      return platform.id;
    });
  }

  private async ask(platformId: string, facts: BriefingFacts, signals: BriefingSignal[]): Promise<WrittenBriefing | null> {
    const candidates = candidatesFor(signals);
    let written: WrittenBriefing | null = null;
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.llm.generateResponse(briefingPrompt(facts, candidates), [], platformId, undefined, {
          systemPromptOverride: BRIEFING_SYSTEM_PROMPT,
          tools: [WRITE_BRIEFING_TOOL],
          toolChoice: { type: "tool", name: WRITE_BRIEFING_TOOL.name },
          // One more round so it can correct an answer that was not usable.
          maxToolIterations: 2,
          executeTool: async (name, input) => {
            if (name !== WRITE_BRIEFING_TOOL.name) return { error: "unknown_tool" };
            written = briefingFrom(input, candidates) ?? written;
            return written
              ? { ok: true, note: "Entregado. Responde solo: ok." }
              : { error: "Ninguna acción es válida: usa los códigos de salón dados y rellena todos los campos." };
          },
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("briefing_timeout")), TIMEOUT_MS);
        }),
      ]);
    } catch (err) {
      // The answer may have arrived before the closing round failed.
      if (!written) throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    return written;
  }
}
