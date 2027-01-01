import { Injectable, Logger, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../common/prisma/prisma.service';
import { FeatureFlagService } from '../common/feature-flags/feature-flag.service';
import { estimateCostUsd, type TokenCounts } from '../virtual-receptionist/providers/anthropic-models';
import { hasTrialAccess } from '@kira/shared';
import { VoiceUsageService } from '../voice/voice-usage.service';
import { clientText as t } from '../translations/client-texts';

/**
 * P2A-staff-copilot: tier-gating + cost-protection + soft-launch flag.
 *
 * The copilot has two feature flags (mirroring RFC §13):
 *   - copilot_read  (Pro+):   read-only tools + briefing card.
 *   - copilot_write (Premium+): all 6 write tools.
 *
 * The FeatureGuard covers the controller-level gate (so an Esencial
 * tenant can never hit the LLM at all). This service is the
 * *fine-grained* gate used by AssistantService.sendMessage to:
 *   - Hide write tools from Pro tenants' prompts.
 *   - Track per-month message + action counters.
 *   - Apply the RFC §15.7 cost-protection auto-pause at 3× the Premium fee.
 *
 * Tests:
 *   - L4 specs in `assistant-tier.service.l4.spec.ts` cover tiering.
 *   - Soft-launch is covered by the new L4 specs (set/unset).
 */

export type CopilotTier = 'free' | 'pro' | 'premium';

/**
 * What a Pro salon may also ask for aloud with «Copiloto por voz»: the
 * diary and the client's file, which is what hands full of dye cannot do.
 * Messages, coupons and the wait list stay in Empresa.
 */
export const VOICE_WRITE_TOOLS = [
  'reschedule_appointment',
  'create_appointment',
  'cancel_appointment',
  'mark_no_show',
  'annotate_client',
] as const;

/** Questions a salon may ask the Copilot per UTC day (D4: fewer in the trial). */
export const COPILOT_DAILY_QUESTIONS = 300;
export const COPILOT_TRIAL_DAILY_QUESTIONS = 30;
/**
 * What the panel's AI may cost the platform per salon and month, in US
 * dollars of model calls (the providers bill in dollars). The Copilot and
 * the support assistant in Ayuda share it: both add to copilot_usage_days.
 *
 * Measured on Claude Haiku 5.5 (2026-12-09): about 0,001 $ a Copilot
 * question and 0,0006 $ a support question, so 5 $ is some 4,500 questions
 * a month -- no salon reaches it by using the panel. It is there for a
 * pricier model in the console (Sonnet 5.5 costs some 20 times more) or a
 * runaway loop. It was 25 $, which the daily question caps never let a salon
 * reach on Haiku 5.5 (about 10 $ at 300 questions every day).
 * COPILOT_MONTHLY_COST_CAP_USD overrides it.
 */
export const COPILOT_MONTHLY_COST_CAP_USD = 5;

/** What a salon is told once the shared monthly AI budget is spent. */
export const PANEL_AI_MONTHLY_CAP_MESSAGE =
  t('copilot.limit.monthlyBudgetSpent');

/** YYYY-MM-DD in UTC: the day the copilot counters belong to. */
export function copilotUsageDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export type CopilotLimit =
  | { ok: true }
  | { ok: false; reason: 'daily' | 'monthly'; message: string };

@Injectable()
export class AssistantTierService {
  private readonly logger = new Logger(AssistantTierService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagService,
    private readonly config: ConfigService,
    // Optional only for the specs that build the service by hand.
    private readonly voice?: VoiceUsageService,
  ) {}

  /**
   * Return the tenant's effective copilot tier based on the FeatureFlag
   * context. Falls back to `free` when the tenant isn't found.
   */
  async resolveTier(tenantId: string): Promise<CopilotTier> {
    const ctx = await this.flags.getContext(tenantId);
    if (!ctx) return 'free';
    if (ctx.planFeatures.includes('copilot_write' as any)) return 'premium';
    if (ctx.planFeatures.includes('copilot_read' as any)) return 'pro';
    return 'free';
  }

  /**
   * Throws ForbiddenException with a tier-aware payload if the tenant
   * doesn't have `copilot_read`. Used at the top of sendMessage to
   * short-circuit before any LLM cost is incurred.
   */
  async assertReadAccess(tenantId: string): Promise<{ tier: CopilotTier }> {
    const tier = await this.resolveTier(tenantId);
    if (tier === 'free') {
      throw new ForbiddenException({
        code: 'COPILOT_NOT_IN_PLAN',
        message: t('copilot.error.notInPlan'),
        upgradeUrl: '/dashboard/billing?source=copilot',
      });
    }
    return { tier };
  }

  /**
   * Returns the subset of read tools the tenant can use. Pro gets 5
   * tools (per RFC §13); Premium keeps the full set.
   */
  async allowedReadTools(tenantId: string): Promise<string[]> {
    const tier = await this.resolveTier(tenantId);
    const all = [
      'get_my_agenda',
      'get_salon_agenda',
      'find_client',
      'list_services',
      'get_client_360',
      // «Clienta actual» (the quick button on the phone): the client in the chair now.
      'get_current_client',
      'find_filling_opportunities',
      'get_low_stock',
      'get_no_show_history',
      'get_top_clients',
      'get_wait_list',
      // M8: a draft is text for her to copy; nothing is sent, no approval.
      'draft_follow_up_message',
      // How KiraRoom works, from the help articles.
      'search_help',
    ];
    if (tier === 'premium' || tier === 'pro') return all;
    return [];
  }

  /**
   * Returns the subset of write tools the tenant can use. Only Premium
   * gets write tools. Manager/owner-of-free still cannot write. An order
   * given by voice opens some of them to Pro (VOICE_WRITE_TOOLS).
   */
  async allowedWriteTools(tenantId: string, opts: { voice?: boolean } = {}): Promise<string[]> {
    const tier = await this.resolveTier(tenantId);
    if (tier === 'pro' && opts.voice) return [...VOICE_WRITE_TOOLS];
    if (tier !== 'premium') return [];
    const all = [
      'send_message',
      'reschedule_appointment',
      'create_appointment',
      'cancel_appointment',
      'mark_no_show',
      'create_coupon',
      'close_waitlist_slot',
      'annotate_client',
    ];
    return all;
  }

  /**
   * Whether this card may be approved: the plan's own written actions, or
   * one asked for by voice while the salon still has the voice add-on.
   */
  async mayResolve(tenantId: string, card: { viaVoice?: boolean }): Promise<boolean> {
    if (await this.flags.isEnabled(tenantId, 'copilot_write')) return true;
    return card.viaVoice === true && (await this.voice?.access(tenantId)) === 'ready';
  }

  /** The voice order this question came from, taken once; false when it is not the person's, old or already used. */
  async takeVoiceOrder(id: string, user: { id: string; tenantId: string }): Promise<boolean> {
    return (await this.voice?.useOrder(id, user)) ?? false;
  }

  /** The model failed: the voice order goes back. */
  async refundVoiceOrder(id: string, tenantId: string): Promise<void> {
    await this.voice
      ?.refundOrder(id, tenantId)
      .catch((err: Error) => this.logger.warn(`Voice order not given back: ${err.message}`));
  }

  // ------------------------------------------------------------------
  //  The Copilot's own counter (copilot_usage_days): questions per day and
  //  real model cost per month. Copilot audit M2/M3, decisions D3/D4.
  // ------------------------------------------------------------------

  /** Questions per day for this salon: fewer while it is in its free trial or its margin after it (D4). */
  async dailyQuestionCap(tenantId: string): Promise<number> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { subscriptionStatus: true, trialEnd: true },
    });
    const inTrial = hasTrialAccess(tenant?.subscriptionStatus, tenant?.trialEnd);
    return inTrial ? COPILOT_TRIAL_DAILY_QUESTIONS : COPILOT_DAILY_QUESTIONS;
  }

  monthlyCostCapUsd(): number {
    const raw = Number(this.config.get<string>('COPILOT_MONTHLY_COST_CAP_USD'));
    return Number.isFinite(raw) && raw > 0 ? raw : COPILOT_MONTHLY_COST_CAP_USD;
  }

  /** What the panel's AI (Copilot + support assistant) has cost this salon this month (UTC), in US dollars. */
  async costThisMonthUsd(tenantId: string, now: Date = new Date()): Promise<number> {
    const agg = await this.prisma.copilotUsageDay.aggregate({
      where: { tenantId, day: { startsWith: copilotUsageDay(now).slice(0, 8) } },
      _sum: { costMicroUsd: true },
    });
    return Number(agg._sum.costMicroUsd ?? 0n) / 1_000_000;
  }

  /** Questions asked today (UTC). */
  async questionsToday(tenantId: string, now: Date = new Date()): Promise<number> {
    const row = await this.prisma.copilotUsageDay.findUnique({
      where: { tenantId_day: { tenantId, day: copilotUsageDay(now) } },
      select: { messages: true },
    });
    return row?.messages ?? 0;
  }

  /**
   * Counts one question and says whether it may go to the model: within
   * the day's questions and the month's cost. The count is taken first, in
   * one atomic upsert, so two questions at once cannot both slip under the
   * cap; a refused question is given back.
   */
  async claimQuestion(tenantId: string, now: Date = new Date()): Promise<CopilotLimit> {
    if (await this.isOverCostCap(tenantId, now)) {
      return {
        ok: false,
        reason: 'monthly',
        message: PANEL_AI_MONTHLY_CAP_MESSAGE,
      };
    }
    const day = copilotUsageDay(now);
    const [row, cap] = await Promise.all([
      this.prisma.copilotUsageDay.upsert({
        where: { tenantId_day: { tenantId, day } },
        create: { tenantId, day, messages: 1 },
        update: { messages: { increment: 1 } },
        select: { messages: true },
      }),
      this.dailyQuestionCap(tenantId),
    ]);
    if (row.messages > cap) {
      await this.releaseQuestion(tenantId, now);
      return {
        ok: false,
        reason: 'daily',
        message: t('copilot.limit.dailyQuestionsSpent', { cap }),
      };
    }
    return { ok: true };
  }

  /** Gives a counted question back (refused, or the model failed before answering). */
  async releaseQuestion(tenantId: string, now: Date = new Date()): Promise<void> {
    await this.prisma.copilotUsageDay
      .updateMany({
        where: { tenantId, day: copilotUsageDay(now), messages: { gt: 0 } },
        data: { messages: { decrement: 1 } },
      })
      .catch((err: Error) => this.logger.warn(`Copilot question not released: ${err.message}`));
  }

  /**
   * Adds what a model call cost, from its tokens and the model's price.
   * A model without a price in the table (anthropic-models.ts) adds
   * nothing and is logged: the cost cap then cannot see it.
   */
  async recordCost(tenantId: string, model: string | null | undefined, usage: TokenCounts | null | undefined, now: Date = new Date()): Promise<void> {
    if (!usage) return;
    const usd = estimateCostUsd(model, usage);
    if (usd === null) {
      this.logger.warn(`Copilot cost not counted: no price for model ${model ?? '(none)'}`);
      return;
    }
    await this.recordMicroCost(tenantId, Math.round(usd * 1_000_000), now);
  }

  /** Adds a cost already in millionths of a dollar (a transcription). */
  async recordMicroCost(tenantId: string, microUsd: number, now: Date = new Date()): Promise<void> {
    const micro = BigInt(Math.max(0, Math.round(microUsd)));
    if (micro === 0n) return;
    const day = copilotUsageDay(now);
    await this.prisma.copilotUsageDay
      .upsert({
        where: { tenantId_day: { tenantId, day } },
        create: { tenantId, day, costMicroUsd: micro },
        update: { costMicroUsd: { increment: micro } },
      })
      .catch((err: Error) => this.logger.warn(`Copilot cost not recorded: ${err.message}`));
  }

  /**
   * Cost protection: true once the Copilot's real model cost this month
   * reaches the cap. It used to estimate 0,02 € a message against 3 × 99 €
   * (about 7,400 questions whatever the model): a pricier model in the
   * console did not move it.
   *
   * A salon with voice has more room, by the orders it pays for.
   */
  async isOverCostCap(tenantId: string, now: Date = new Date()): Promise<boolean> {
    const spent = await this.costThisMonthUsd(tenantId, now);
    const cap = this.monthlyCostCapUsd();
    if (spent < cap) return false;
    return spent >= cap + ((await this.voice?.extraAiBudgetUsd(tenantId, now)) ?? 0);
  }
}
