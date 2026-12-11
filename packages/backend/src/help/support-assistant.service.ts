import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/cache/redis.service';
import { FeatureFlagService } from '../common/feature-flags/feature-flag.service';
import { LLMService } from '../virtual-receptionist/services/llm.service';
import { BugReportService } from '../bug-reports/bug-report.service';
import { AssistantTierService, PANEL_AI_MONTHLY_CAP_MESSAGE } from '../assistant/assistant-tier.service';
import type { TokenCounts } from '../virtual-receptionist/providers/anthropic-models';
import type { HelpPlan } from './help-article';
import { HELP_ARTICLES } from './help-articles';
import { searchHelp } from './help-search';
import { inTrialGrace, withPageContext, type PageContext } from '@kira/shared';
import { SUPPORT_TOOLS, buildSupportSystemPrompt } from './support-assistant-prompt';

export interface SupportUser {
  id: string;
  tenantId: string;
  role: string;
  email?: string | null;
}

export interface SupportChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type SupportCaseCategory = 'error' | 'cobros' | 'facturas' | 'cuenta' | 'datos' | 'otro';

export interface SupportCaseProposal {
  subject: string;
  summary: string;
  category: SupportCaseCategory;
}

export interface SupportReply {
  reply: string;
  /** Articles the answer came from, for the panel to show as links. */
  articles: Array<{ slug: string; title: string }>;
  /** A case the assistant prepared: the panel shows it with a "send" button. */
  supportCase: SupportCaseProposal | null;
}

/** Questions one person may ask per minute, and a salon per day. */
export const SUPPORT_LIMITS = { perUserPerMinute: 6, perTenantPerDay: 80 } as const;

/** What the assistant may read of the conversation the panel sends back. */
export const SUPPORT_HISTORY_MESSAGES = 12;

const CATEGORIES: SupportCaseCategory[] = ['error', 'cobros', 'facturas', 'cuenta', 'datos', 'otro'];

const CATEGORY_NAMES: Record<SupportCaseCategory, string> = {
  error: 'Algo falla',
  cobros: 'Cobros de KiraRoom',
  facturas: 'Facturas y Verifactu',
  cuenta: 'Cuenta y accesos',
  datos: 'Datos',
  otro: 'Otro',
};

const TIMEOUT_MS = 45_000;

const FAILED_REPLY =
  'Ahora mismo no puedo responder: el servicio de IA ha fallado. Prueba otra vez en un momento, o busca tu duda en los artículos de ayuda.';

function clip(text: unknown, max: number): string {
  const s = typeof text === 'string' ? text.trim() : '';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** The case as the assistant proposed it, cut to size and with a known category. */
export function supportCaseFrom(input: unknown): SupportCaseProposal | null {
  const raw = (input ?? {}) as Record<string, unknown>;
  const subject = clip(raw.subject, 120);
  const summary = clip(raw.summary, 1500);
  if (!subject || !summary) return null;
  const category = CATEGORIES.includes(raw.category as SupportCaseCategory) ? (raw.category as SupportCaseCategory) : 'otro';
  return { subject, summary, category };
}

/**
 * The support assistant behind Ayuda: a short model call with two tools,
 * the help search and the case proposal. Nothing is stored: the panel keeps
 * the conversation and sends its last messages with each question.
 */
@Injectable()
export class SupportAssistantService {
  private readonly logger = new Logger(SupportAssistantService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly flags: FeatureFlagService,
    private readonly llm: LLMService,
    private readonly bugReports: BugReportService,
    // The salon's monthly AI budget, shared with the Copilot (copilot_usage_days).
    private readonly tiers: AssistantTierService,
  ) {}

  private async withinLimits(user: SupportUser): Promise<boolean> {
    const minute = Math.floor(Date.now() / 60_000);
    const day = new Date().toISOString().slice(0, 10);
    const perUser = await this.redis.increment(`support-chat:user:${user.id}:${minute}`, 120);
    if (perUser > SUPPORT_LIMITS.perUserPerMinute) return false;
    const perTenant = await this.redis.increment(`support-chat:tenant:${user.tenantId}:${day}`, 2 * 86_400);
    return perTenant <= SUPPORT_LIMITS.perTenantPerDay;
  }

  private async salonContext(user: SupportUser) {
    const [tenant, flags] = await Promise.all([
      this.prisma.tenant.findUnique({
        where: { id: user.tenantId },
        select: { name: true, subscriptionStatus: true, trialEnd: true },
      }),
      this.flags.getContext(user.tenantId),
    ]);
    const plan = (['esencial', 'pro', 'empresa'] as const).includes(flags?.plan as HelpPlan)
      ? (flags?.plan as HelpPlan)
      : null;
    return {
      salonName: tenant?.name ?? 'tu salón',
      plan,
      inTrial: tenant?.subscriptionStatus === 'trialing',
      inGrace: inTrialGrace(tenant?.subscriptionStatus, tenant?.trialEnd),
      role: user.role,
    };
  }

  async ask(user: SupportUser, messages: SupportChatMessage[], pageContext?: PageContext): Promise<SupportReply> {
    const recent = messages.slice(-SUPPORT_HISTORY_MESSAGES);
    const question = recent[recent.length - 1];
    if (!question || question.role !== 'user') {
      throw new HttpException('La última pregunta tiene que ser tuya.', HttpStatus.BAD_REQUEST);
    }
    if (!(await this.withinLimits(user))) {
      return {
        reply: 'Has hecho muchas preguntas seguidas. Espera un poco, o busca tu duda en los artículos de ayuda.',
        articles: [],
        supportCase: null,
      };
    }

    // The Copilot and this assistant spend from one monthly budget per salon:
    // past it, no model call. The articles and the contact form still work.
    if (await this.tiers.isOverCostCap(user.tenantId)) {
      return { reply: PANEL_AI_MONTHLY_CAP_MESSAGE, articles: [], supportCase: null };
    }

    const ctx = await this.salonContext(user);
    const cited = new Map<string, string>();
    let supportCase: SupportCaseProposal | null = null;

    const executeTool = async (name: string, input: unknown) => {
      const args = (input ?? {}) as Record<string, unknown>;
      if (name === 'search_help') {
        const hits = searchHelp(HELP_ARTICLES, clip(args.query, 200), { limit: 4, plan: ctx.plan });
        for (const h of hits.slice(0, 2)) cited.set(h.article.slug, h.article.title);
        if (hits.length === 0) return { results: [], note: 'Ningún artículo trata de esto.' };
        return {
          results: hits.map(({ article }) => ({
            slug: article.slug,
            title: article.title,
            url: `/dashboard/ayuda/${article.slug}`,
            plans: article.plans ?? 'todos',
            audience: article.audience ?? 'todo el equipo',
            body: article.body,
          })),
        };
      }
      if (name === 'propose_support_case') {
        supportCase = supportCaseFrom(input);
        return supportCase
          ? { ok: true, note: 'El panel le muestra el caso con un botón para enviarlo. No se ha enviado.' }
          : { error: 'Faltan el asunto o el resumen.' };
      }
      return { error: `unknown_tool:${name}` };
    };

    let timer: NodeJS.Timeout | undefined;
    try {
      const generation = await Promise.race([
        this.llm.generateResponse(
          // The screen she asks from: one line on this turn, never in the
          // system prompt (its bytes are the cached prefix).
          withPageContext(question.content, pageContext),
          recent.slice(0, -1).map((m) => ({ role: m.role, content: m.content })),
          user.tenantId,
          undefined,
          {
            tools: SUPPORT_TOOLS as any,
            executeTool,
            maxToolIterations: 4,
            toolChoice: 'auto',
            systemPromptOverride: buildSupportSystemPrompt(ctx),
          },
        ),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('support_chat_timeout')), TIMEOUT_MS);
        }),
      ]);
      await this.tiers.recordCost(user.tenantId, generation.model, generation.usage as TokenCounts | undefined);
      const reply = (generation as { finishReason?: string }).finishReason === 'refusal'
        ? 'No puedo ayudarte con eso. Si es una duda sobre KiraRoom, prueba a preguntarla de otra forma.'
        : generation.text?.trim() || FAILED_REPLY;
      return {
        reply,
        articles: [...cited].map(([slug, title]) => ({ slug, title })),
        supportCase,
      };
    } catch (err) {
      this.logger.error(`Support chat failed for tenant=${user.tenantId}: ${(err as Error)?.message ?? err}`);
      // What a failed call had already spent still counts.
      const spent = err as { usage?: TokenCounts; model?: string };
      if (spent?.usage) await this.tiers.recordCost(user.tenantId, spent.model, spent.usage);
      return { reply: FAILED_REPLY, articles: [], supportCase: null };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * The case the person decided to send: a BugReport of kind `support`, so it
   * lands where the founder already looks (console, weekly digest, email),
   * with the conversation that led to it.
   */
  async sendCase(
    user: SupportUser,
    input: SupportCaseProposal & { messages?: SupportChatMessage[]; currentUrl?: string },
  ): Promise<string> {
    const proposal = supportCaseFrom(input);
    if (!proposal) throw new HttpException('Escribe un asunto y qué pasa.', HttpStatus.BAD_REQUEST);
    const transcript = (input.messages ?? [])
      .slice(-SUPPORT_HISTORY_MESSAGES)
      .map((m) => ({ role: m.role === 'assistant' ? 'asistente' : 'salón', text: clip(m.content, 1200) }));
    return this.bugReports.submit({
      kind: 'support',
      subject: `[Soporte · ${CATEGORY_NAMES[proposal.category]}] ${proposal.subject}`,
      description: proposal.summary,
      currentUrl: input.currentUrl,
      context: { kind: 'support', category: proposal.category, role: user.role, transcript },
      tenantId: user.tenantId,
      authorId: user.id,
      accountEmail: user.email ?? null,
    });
  }
}
