import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  parseSpokenDecision,
  stripWakePhrase,
  VOICE_DECISION_MAX_SECONDS,
  VOICE_ORDER_MAX_SECONDS,
  type SpokenDecision,
  type VoiceDecisionResult,
  type VoiceOrderResult,
  type VoiceStatus,
} from "@kira/shared";
import { PrismaService } from "../common/prisma/prisma.service";
import { addDays, salonToday } from "../analytics/analytics-metrics";
import { safeTimeZone } from "../gift-cards/gift-card-expiry";
import { ActionApprovalService, type ResolvedApproval } from "../assistant/action-approval.service";
import { AssistantService } from "../assistant/assistant.service";
import { AssistantTierService } from "../assistant/assistant-tier.service";
import { SalonCopilotToolsService } from "../assistant/tools/salon-copilot-tools";
import { clientText as t } from "../translations/client-texts";
import { TranscriptionService, type Transcription } from "./transcription.service";
import { VoiceUsageService } from "./voice-usage.service";
import { readWav } from "./wav";

export interface VoiceUser {
  id: string;
  tenantId: string;
  role: string;
}

/** Spoken answers one card takes before it is left to the button: whatever keeps talking is not an answer. */
const MAX_DECISION_ATTEMPTS = 5;
/** The Copilot thread of the Siri shortcut, apart from the panel's. */
const SIRI_SESSION = "siri";
const SIRI_MAX_CHARS = 600;

const MANAGES = ["owner", "admin"];

@Injectable()
export class VoiceService {
  private readonly logger = new Logger(VoiceService.name);
  /** Approval id → spoken answers heard (one API instance: memory is enough). */
  private readonly attempts = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: VoiceUsageService,
    private readonly transcription: TranscriptionService,
    private readonly tiers: AssistantTierService,
    private readonly assistant: AssistantService,
    private readonly approvals: ActionApprovalService,
    private readonly tools: SalonCopilotToolsService,
  ) {}

  async status(user: VoiceUser): Promise<VoiceStatus> {
    const access = await this.usage.access(user.tenantId);
    if (access !== "ready") return { access, usage: null, canBuyPack: false };
    const usage = await this.usage.usage(user.tenantId);
    return { access, usage, canBuyPack: usage.pack !== null && MANAGES.includes(user.role) };
  }

  /**
   * One order: the recording in, its words out, and one order less. The
   * words go to the Copilot afterwards, as a message that names the order.
   * It costs nothing when nothing was said, when it was not for Kira or when
   * the service failed.
   */
  async order(user: VoiceUser, audio: Buffer, opts: { source: "tap" | "wake"; phrase: boolean }): Promise<VoiceOrderResult> {
    await this.assertAccess(user.tenantId);
    const length = this.lengthOf(audio, VOICE_ORDER_MAX_SECONDS);
    if (await this.tiers.isOverCostCap(user.tenantId)) {
      throw new ForbiddenException({ code: "VOICE_AI_BUDGET_SPENT", message: t("copilot.limit.monthlyBudgetSpent") });
    }
    const reservation = await this.usage.reserve(user.tenantId);
    if (!reservation) throw await this.noOrdersLeft(user);

    let heard: Transcription;
    try {
      heard = await this.transcription.transcribe(audio, length, await this.knownNames(user));
    } catch {
      await this.usage.release(reservation);
      throw new ServiceUnavailableException({ code: "VOICE_NOT_HEARD", message: t("voice.error.transcriptionFailed") });
    }
    await this.tiers.recordMicroCost(user.tenantId, heard.costMicroUsd);

    const text = opts.phrase ? stripWakePhrase(heard.text) : heard.text;
    if (!text) {
      await this.usage.release(reservation);
      return { orderId: null, text: "", forKira: text !== null, usage: await this.usage.usage(user.tenantId) };
    }
    const orderId = await this.usage.recordOrder(reservation, {
      userId: user.id,
      source: opts.source,
      provider: heard.provider,
      audioMs: length,
      costMicroUsd: heard.costMicroUsd,
    });
    return { orderId, text, forKira: true, usage: await this.usage.usage(user.tenantId) };
  }

  /**
   * The spoken answer to a card. The words are read here, not in the
   * browser and not by the model: only «sí, confirma» and its like approve.
   * What moves money or writes to a client in free text stays on the button.
   */
  async decide(user: VoiceUser, approvalId: string, audio: Buffer): Promise<VoiceDecisionResult> {
    await this.assertAccess(user.tenantId);
    const length = this.lengthOf(audio, VOICE_DECISION_MAX_SECONDS);
    const card = await this.approvals.getForUser(approvalId, user.id);
    if (card.tenantId !== user.tenantId) throw new NotFoundException("approval_not_found");
    if (card.status !== "pending" || card.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException({ code: "VOICE_CARD_CLOSED", message: t("voice.error.cardClosed") });
    }
    if (!(await this.confirmable(user, card))) {
      throw new ForbiddenException({ code: "VOICE_SCREEN_ONLY", message: t("voice.error.screenOnly") });
    }
    if (!this.mayTry(approvalId) || (await this.tiers.isOverCostCap(user.tenantId))) {
      throw new ForbiddenException({ code: "VOICE_SCREEN_ONLY", message: t("voice.error.useButton") });
    }

    let heard: Transcription;
    try {
      heard = await this.transcription.transcribe(audio, length, ["sí, confirma", "no"]);
    } catch {
      throw new ServiceUnavailableException({ code: "VOICE_NOT_HEARD", message: t("voice.error.transcriptionFailed") });
    }
    await this.tiers.recordMicroCost(user.tenantId, heard.costMicroUsd);

    const decision = parseSpokenDecision(heard.text);
    if (decision === "unclear") return { decision, status: "pending", message: null };
    return this.resolve(user, approvalId, decision);
  }

  /**
   * «Oye Siri, Kira»: Siri has already written down what was said. Answers
   * in a couple of sentences for Siri to read; always an answer, since a
   * shortcut shows an error as gibberish.
   */
  async siri(user: VoiceUser, said: string): Promise<{ reply: string }> {
    const text = said.replace(/\s+/g, " ").trim().slice(0, SIRI_MAX_CHARS);
    if (!text) return { reply: t("voice.siri.nothingHeard") };
    if ((await this.usage.access(user.tenantId)) !== "ready") return { reply: t("voice.error.notAvailable") };
    try {
      const decision = parseSpokenDecision(text);
      if (decision !== "unclear") {
        const card = await this.lastSiriCard(user);
        if (card && (await this.confirmable(user, card))) {
          const done = await this.resolve(user, card.id, decision);
          return { reply: done.message ?? t("voice.siri.done") };
        }
        return { reply: t("voice.siri.nothingPending") };
      }
      if (await this.tiers.isOverCostCap(user.tenantId)) return { reply: t("copilot.limit.monthlyBudgetSpent") };
      const reservation = await this.usage.reserve(user.tenantId);
      if (!reservation) return { reply: t("voice.error.noOrdersLeft") };
      const voiceOrderId = await this.usage.recordOrder(reservation, { userId: user.id, source: "siri" });
      const answer = await this.assistant.sendMessage(user, {
        content: stripWakePhrase(text) || text,
        sessionId: SIRI_SESSION,
        voiceOrderId,
      });
      const cards = answer.pendingApprovals ?? [];
      if (cards.length === 0) return { reply: answer.message.content };
      const last = cards[cards.length - 1];
      const ask = cards.length === 1 && last.byVoice ? t("voice.siri.howToConfirm") : t("voice.siri.screenOnly");
      return { reply: `${last.preview} ${ask}` };
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500) return { reply: messageOf(error) };
      this.logger.error(`Siri order failed for tenant=${user.tenantId}: ${(error as Error).message}`);
      return { reply: t("voice.siri.failed") };
    }
  }

  // ---- Internals -----------------------------------------------------

  private async resolve(user: VoiceUser, id: string, decision: Exclude<SpokenDecision, "unclear">): Promise<VoiceDecisionResult> {
    this.attempts.delete(id);
    if (decision === "reject") {
      await this.approvals.reject(id, user.id);
      return { decision, status: "rejected", message: t("voice.reply.rejected") };
    }
    const done = await this.approvals.approveAndExecute(id, user.id, {
      tenantId: user.tenantId,
      userId: user.id,
      role: user.role,
    });
    return { decision, status: done.status, message: outcomeOf(done) };
  }

  private confirmable(user: VoiceUser, card: { toolName: string; toolInput: unknown; viaVoice: boolean }): Promise<boolean> {
    if (!card.viaVoice) return Promise.resolve(false);
    return this.tools.canConfirmByVoice(card.toolName, card.toolInput, {
      prisma: this.prisma,
      tenantId: user.tenantId,
      userId: user.id,
      role: user.role as any,
    });
  }

  private lastSiriCard(user: VoiceUser) {
    return this.prisma.actionApproval.findFirst({
      where: {
        userId: user.id,
        tenantId: user.tenantId,
        status: "pending",
        viaVoice: true,
        expiresAt: { gt: new Date() },
        messages: { some: { conversation: { sessionId: SIRI_SESSION } } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  private mayTry(approvalId: string): boolean {
    const tries = (this.attempts.get(approvalId) ?? 0) + 1;
    if (tries > MAX_DECISION_ATTEMPTS) return false;
    if (this.attempts.size > 2_000) this.attempts.clear();
    this.attempts.set(approvalId, tries);
    return true;
  }

  private async assertAccess(tenantId: string): Promise<void> {
    if ((await this.usage.access(tenantId)) !== "ready") {
      throw new ForbiddenException({ code: "VOICE_NOT_AVAILABLE", message: t("voice.error.notAvailable") });
    }
  }

  private lengthOf(audio: Buffer, maxSeconds: number): number {
    const wav = readWav(audio, maxSeconds);
    if (wav.ok === true) return wav.ms;
    const message = {
      invalid: t("voice.error.audio.invalid"),
      too_short: t("voice.error.audio.too_short"),
      too_long: t("voice.error.audio.too_long", { max: maxSeconds }),
    }[wav.problem];
    throw new BadRequestException({ code: "VOICE_BAD_AUDIO", message });
  }

  private async noOrdersLeft(user: VoiceUser): Promise<ForbiddenException> {
    const usage = await this.usage.usage(user.tenantId);
    const message = usage.pack && MANAGES.includes(user.role) ? t("voice.error.noOrdersLeftPack") : t("voice.error.noOrdersLeft");
    return new ForbiddenException({ code: "VOICE_ORDERS_SPENT", message });
  }

  /**
   * The names the transcriber should expect: the clients of today and
   * tomorrow (for a professional, only her own), the team and the services.
   * No more than that: a whole client list would be personal data sent for
   * nothing, and long lists make the result worse.
   */
  private async knownNames(user: VoiceUser): Promise<string[]> {
    try {
      const tenant = await this.prisma.tenant.findUnique({ where: { id: user.tenantId }, select: { timezone: true } });
      const today = salonToday(safeTimeZone(tenant?.timezone));
      const ownAgenda = MANAGES.includes(user.role) ? {} : { professional: { userId: user.id } };
      const [visits, team, services] = await Promise.all([
        this.prisma.appointment.findMany({
          where: {
            tenantId: user.tenantId,
            isTest: false,
            status: { not: "cancelled" },
            scheduledDate: { gte: new Date(`${today}T00:00:00.000Z`), lte: new Date(`${addDays(today, 1)}T00:00:00.000Z`) },
            ...ownAgenda,
          },
          orderBy: [{ scheduledDate: "asc" }, { scheduledTime: "asc" }],
          take: 30,
          select: { client: { select: { firstName: true, lastName: true } } },
        }),
        this.prisma.professional.findMany({ where: { tenantId: user.tenantId }, take: 10, select: { firstName: true } }),
        this.prisma.service.findMany({ where: { tenantId: user.tenantId, isActive: true }, take: 12, select: { name: true } }),
      ]);
      return [
        "Kira",
        ...team.map((p) => p.firstName),
        ...visits.map((v) => `${v.client?.firstName ?? ""} ${v.client?.lastName ?? ""}`),
        ...services.map((s) => s.name),
      ];
    } catch (error) {
      // Only a help for the ear: the order goes on without it.
      this.logger.warn(`No names for the transcription: ${(error as Error).message}`);
      return [];
    }
  }
}

/** What became of the action, to be said: the tool's own message when it has one. */
function outcomeOf(done: ResolvedApproval): string {
  const result = (done.resultSnapshot && typeof done.resultSnapshot === "object" ? done.resultSnapshot : {}) as Record<string, unknown>;
  const message = typeof result.message === "string" ? result.message : null;
  if (done.status !== "executed" || result.error) return message ?? t("voice.reply.notDone");
  return message ?? t("voice.reply.done");
}

function messageOf(error: HttpException): string {
  const body = error.getResponse();
  const message = typeof body === "string" ? body : (body as { message?: unknown }).message;
  return typeof message === "string" ? message : t("voice.siri.failed");
}
