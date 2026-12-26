import { BadRequestException, Controller, Post, Get, Req, Body, Param, Query, UseGuards, ValidationPipe, Logger, ForbiddenException } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles, SALON_MANAGERS } from '../auth/decorators/roles.decorator';
import { FeatureGuard } from '../common/guards/feature.guard';
import { Feature } from '../common/decorators/feature.decorator';
import { AssistantService } from './assistant.service';
import { ParseCuidPipe } from './parse-cuid.pipe';
import { ActionApprovalService } from './action-approval.service';
import { AssistantTierService } from './assistant-tier.service';
import { NotDuringSupport } from '../common/decorators/not-during-support.decorator';
import { aiUsageThisMonth } from '../common/ai-usage/ai-monthly-usage';
import { clientText as t } from '../translations/client-texts';
import {
  SendAssistantMessageSchema,
  CreateAssistantConversationSchema,
  ApprovalActionSchema,
  type SendAssistantMessageDto,
  type CreateAssistantConversationDto,
  type ApprovalActionDto,
} from '@kira/shared';

interface AuthedRequest {
  user: { id: string; tenantId: string; role: string };
}

/**
 * REST API for the in-app staff copilot. All endpoints are JWT-guarded
  * and scoped to (userId, tenantId) — a user can only see their own
  * conversation, their own approvals, etc. The copilot is never
  * shared with the customer-side Virtual Receptionist.
 */
@ApiTags('staff-copilot')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, FeatureGuard)
// P2A-staff-copilot: allow all non-client roles. The `manager` and
// `receptionist` values come from the JWT payload and are mapped to
// `admin` / `staff` at the service layer (these positions are not in
// the Prisma UserRole enum yet — see the sprint 13 follow-up to add
// them).
@Roles('owner', 'admin', 'staff', 'saas_owner' as any)
@Controller('assistant')
export class AssistantController {
  private readonly logger = new Logger(AssistantController.name);

  constructor(
    private readonly assistantService: AssistantService,
    private readonly approvals: ActionApprovalService,
    private readonly tiers: AssistantTierService,
  ) {}

  @Post('conversations')
  @ApiOperation({ summary: 'Get-or-create the persistent staff-copilot conversation for the calling user' })
  async createConversation(
    @Req() req: AuthedRequest,
    @Body(new ValidationPipe()) body: CreateAssistantConversationDto & { fresh?: boolean },
  ) {
    // "Nueva conversación" asks for an empty thread; otherwise the
    // persistent one, created on first use.
    if (body?.fresh === true) {
      return this.assistantService.startConversation(req.user.id, req.user.tenantId);
    }
    return this.assistantService.getOrCreateConversation(
      req.user.id,
      req.user.tenantId,
      body.title,
    );
  }

  @Get('conversations')
  @ApiOperation({ summary: 'List the calling user\'s staff-copilot conversations' })
  async listConversations(@Req() req: AuthedRequest) {
    return this.assistantService.listConversations(req.user.id, req.user.tenantId);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({ summary: 'Page through the messages of a staff-copilot conversation' })
  async listMessages(
    @Req() req: AuthedRequest,
    @Param('id', ParseCuidPipe) id: string,
  ) {
    return this.assistantService.listMessages(id, req.user.id);
  }

  @Post('messages')
  @Feature('copilot_read' as any)
  // P2A-staff-copilot-sprint15: 60 messages / minute / user (RFC §10.2).
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  @ApiOperation({ summary: 'Send a user message; the LLM replies with grounded salon data' })
  async sendMessage(
    @Req() req: AuthedRequest,
    @Body(new ValidationPipe()) body: SendAssistantMessageDto,
  ) {
    // The DTO is a zod type, which ValidationPipe cannot see: parse it here
    // so an empty or 50 kB message never reaches the LLM.
    const parsed = SendAssistantMessageSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join('; '));
    }
    const dto: SendAssistantMessageDto = parsed.data;
    return this.assistantService.sendMessage(
      {
        id: req.user.id,
        tenantId: req.user.tenantId,
        role: req.user.role,
      },
      dto,
    );
  }

  /**
   * Thumbs up/down under a copilot reply (feedback-bar.tsx). Stored in
   * CopilotFeedback for the platform team to review answer quality.
   */
  @Post('feedback')
  @Feature('copilot_read' as any)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: 'Rate a copilot reply (1 = useful, -1 = not useful)' })
  async submitFeedback(
    @Req() req: AuthedRequest,
    @Body() body: { messageId?: unknown; rating?: unknown; comment?: unknown },
  ) {
    const messageId = typeof body?.messageId === 'string' ? body.messageId : '';
    const rating = body?.rating === 1 || body?.rating === -1 ? body.rating : null;
    if (!messageId || messageId.length > 64 || rating === null) {
      throw new BadRequestException('messageId and rating (1 or -1) are required');
    }
    if (body.comment != null && (typeof body.comment !== 'string' || body.comment.length > 500)) {
      throw new BadRequestException('comment must be text of at most 500 characters');
    }
    return this.assistantService.submitFeedback(
      { id: req.user.id, tenantId: req.user.tenantId },
      { messageId, rating, comment: (body.comment as string | undefined) ?? null },
    );
  }

  /**
   * P2A-copilot-sprint13: the "good morning" briefing for the calling
   * user. Returns today's appointments + pending confirmations + gaps
   * + low-stock + at-risk clients, all scoped to the caller's role.
   * Consumed by the `<BriefingCard />` on the panel.
   */
  @Get('insights/daily')
  @Feature('copilot_read' as any)
  @ApiOperation({ summary: 'Daily briefing for the calling user' })
  async dailyBriefing(@Req() req: AuthedRequest) {
    return this.assistantService.getDailyBriefing({
      id: req.user.id,
      tenantId: req.user.tenantId,
      role: req.user.role,
    });
  }

  /**
   * P2A-staff-copilot-sprint15: the tenant's effective copilot tier
   * and the tool sets that tier unlocks. Consumed by the panel to
   * decide whether to show the upgrade prompt on a fresh open.
   */
  @Get('tier')
  @ApiOperation({ summary: 'Effective copilot tier + tool sets for the calling tenant' })
  async getTier(@Req() req: AuthedRequest) {
    const tenantId = req.user.tenantId;
    const tier = await this.tiers.resolveTier(tenantId);
    const [readTools, writeTools] = await Promise.all([
      this.tiers.allowedReadTools(tenantId),
      this.tiers.allowedWriteTools(tenantId),
    ]);
    return { tier, readTools, writeTools };
  }

  /**
   * P2A-staff-copilot-sprint15: monthly usage stats for the
   * admin/debug panel. Returns message counts, action counts,
   * top users, and the cost-protection flag.
   *
   * The whole salon's month (the Uso del copiloto screen): managers and
   * the platform owner, not staff.
   */
  @Get('usage')
  @Roles(...SALON_MANAGERS, 'saas_owner' as any)
  @Feature('copilot_read' as any)
  @ApiOperation({ summary: 'Monthly copilot usage stats for the calling tenant' })
  async getUsage(@Req() req: AuthedRequest) {
    const tenantId = req.user.tenantId;
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);

    const [messageCount, actionCount, topUsers, approvalRate, overCap, questionsToday, dailyQuestionCap] =
      await Promise.all([
        this.assistantService['prisma'].assistantMessage.groupBy({
          by: ['role'],
          where: { conversation: { tenantId }, createdAt: { gte: start } },
          _count: { _all: true },
        }),
        // B11: only the actions really carried out (it counted rejected
        // and expired ones too).
        this.assistantService['prisma'].actionApproval.count({
          where: { tenantId, createdAt: { gte: start }, status: 'executed' },
        }),
        this.assistantService['prisma'].assistantMessage.groupBy({
          by: ['conversationId'],
          where: { conversation: { tenantId }, createdAt: { gte: start } },
          _count: { _all: true },
          orderBy: { _count: { conversationId: 'desc' } },
          take: 5,
        }),
        this.assistantService['prisma'].actionApproval.groupBy({
          by: ['status'],
          where: { tenantId, createdAt: { gte: start } },
          _count: { _all: true },
        }),
        this.tiers.isOverCostCap(tenantId),
        // The Copilot's own counter (copilot_usage_days), apart from the receptionist's.
        this.tiers.questionsToday(tenantId),
        this.tiers.dailyQuestionCap(tenantId),
      ]);

    // B11: the busiest conversations were shown as bare ids. Who had them
    // and the title (never their content).
    const conversations = topUsers.length
      ? await this.assistantService['prisma'].assistantConversation.findMany({
          where: { tenantId, id: { in: topUsers.map((u: any) => u.conversationId) } },
          select: {
            id: true,
            title: true,
            updatedAt: true,
            user: { select: { firstName: true, lastName: true } },
          },
        })
      : [];
    const conversationById = new Map(conversations.map((c) => [c.id, c]));

    return {
      month: start.toISOString().slice(0, 7),
      messages: messageCount.reduce(
        (acc: any, r: any) => ({ ...acc, [r.role]: r._count._all }),
        {} as Record<string, number>,
      ),
      actionsTotal: actionCount,
      approvalBreakdown: approvalRate.reduce(
        (acc: any, r: any) => ({ ...acc, [r.status]: r._count._all }),
        {} as Record<string, number>,
      ),
      topConversations: topUsers.map((u: any) => {
        const c = conversationById.get(u.conversationId);
        return {
          conversationId: u.conversationId,
          messages: u._count._all,
          userName: c ? [c.user?.firstName, c.user?.lastName].filter(Boolean).join(' ') || null : null,
          title: c?.title ?? null,
          lastAt: c?.updatedAt.toISOString() ?? null,
        };
      }),
      overCostCap: overCap,
      questionsToday,
      dailyQuestionCap,
    };
  }

  // ----------------------------------------------------------------
  //  Sprint 14: ActionApproval endpoints
  // ----------------------------------------------------------------

  @Get('approvals')
  @Feature('copilot_read' as any)
  @ApiOperation({ summary: 'List pending approvals for the calling user' })
  async listApprovals(@Req() req: AuthedRequest) {
    return this.approvals.listForUser(req.user.id, req.user.tenantId);
  }

  @Get('approvals/:id')
  @Feature('copilot_read' as any)
  @ApiOperation({ summary: 'Approval detail (preview, tool, input, expiresAt)' })
  async getApproval(
    @Req() req: AuthedRequest,
    @Param('id', ParseCuidPipe) id: string,
  ) {
    return this.approvals.getForUser(id, req.user.id);
  }

  @Post('approvals/:id/resolve')
  // D7 (Copilot audit): support may read the salon's copilot, never approve
  // an action that would run in the owner's name.
  @NotDuringSupport()
  // copilot_write, checked below: a Pro salon may approve what it asked for
  // by voice, and anyone may reject.
  @Feature('copilot_read' as any)
  // Sprint 15: 5 actions / minute / user (RFC §10.2).
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Approve or reject a pending action' })
  async resolveApproval(
    @Req() req: AuthedRequest,
    @Param('id', ParseCuidPipe) id: string,
    @Body(new ValidationPipe()) body: ApprovalActionDto,
  ) {
    if (body.action === 'approve') {
      const card = await this.approvals.getForUser(id, req.user.id);
      if (!(await this.tiers.mayResolve(req.user.tenantId, card))) {
        throw new ForbiddenException({
          code: 'FEATURE_NOT_IN_PLAN',
          message: t('copilot.error.writeNotInPlan'),
          upgradeUrl: '/dashboard/billing',
        });
      }
      return this.approvals.approveAndExecute(id, req.user.id, {
        tenantId: req.user.tenantId,
        userId: req.user.id,
        role: req.user.role,
      });
    }
    return this.approvals.reject(id, req.user.id, body.reason);
  }

  // ----------------------------------------------------------------
  //  Sprint 16 — SaaS platform admin reporting
  // ----------------------------------------------------------------

  /**
   * Per-tenant copilot usage aggregated for the SaaS admin dashboard.
   * Returns one row per tenant that used the copilot in the requested
   * month, with message counts, action counts and the cost-protection
   * flag. Used by the platform team to monitor adoption during the
   * soft-launch.
   *
   * `month` is optional and defaults to the current calendar month
   * (`YYYY-MM`). The endpoint requires `saas_owner` on the JWT — we
   * check it inline (cheap) rather than wiring a dedicated guard for
   * this single endpoint.
   */
  @Get('saas/admin/assistant/usage')
  @ApiOperation({ summary: 'SaaS admin: per-tenant copilot usage for a month' })
  async saasUsage(
    @Req() req: AuthedRequest,
    @Query('month') month?: string,
  ) {
    if (req.user.role !== 'saas_owner') {
      throw new ForbiddenException('SaaS admin only');
    }

    const yyyymm = month ?? (() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    })();
    const [yearStr, monthStr] = yyyymm.split('-');
    const year = Number(yearStr);
    const monthIdx = Number(monthStr);
    if (!Number.isFinite(year) || !Number.isFinite(monthIdx) || monthIdx < 1 || monthIdx > 12) {
      throw new ForbiddenException(`Invalid month: ${month}. Expected YYYY-MM.`);
    }
    const start = new Date(Date.UTC(year, monthIdx - 1, 1));
    const end = new Date(Date.UTC(year, monthIdx, 1));

    // Tenants with any copilot activity in the month.
    const tenantIds = await this.assistantService['prisma'].assistantMessage.findMany({
      where: {
        conversation: { tenantId: { not: '' } },
        createdAt: { gte: start, lt: end },
      },
      select: { conversation: { select: { tenantId: true } } },
      distinct: ['conversationId'],
    });
    const ids = Array.from(new Set(tenantIds.map((r: any) => r.conversation.tenantId)));

    if (ids.length === 0) {
      return { month: yyyymm, totalTenants: 0, tenants: [] };
    }

    const [tenants, msgAggs, actionAggs, costAggs] = await Promise.all([
      this.assistantService['prisma'].tenant.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          name: true,
          plan: true,
          subscriptionStatus: true,
          aiConversationsUsed: true,
          aiConversationsPeriod: true,
        },
      }),
      this.assistantService['prisma'].assistantMessage.groupBy({
        by: ['conversationId'],
        where: {
          conversation: { tenantId: { in: ids } },
          createdAt: { gte: start, lt: end },
          role: { in: ['user', 'assistant'] },
        },
        _count: { _all: true },
      }),
      this.assistantService['prisma'].actionApproval.groupBy({
        by: ['tenantId'],
        where: { tenantId: { in: ids }, createdAt: { gte: start, lt: end } },
        _count: { _all: true },
      }),
      // The real model cost, from the Copilot's own counter.
      this.assistantService['prisma'].copilotUsageDay.groupBy({
        by: ['tenantId'],
        where: { tenantId: { in: ids }, day: { startsWith: `${yyyymm}-` } },
        _sum: { costMicroUsd: true, messages: true },
      }),
    ]);

    // Aggregate messages by tenantId.
    const conversationsByTenant = await this.assistantService['prisma'].assistantConversation
      .findMany({
        where: { tenantId: { in: ids }, createdAt: { gte: start, lt: end } },
        select: { id: true, tenantId: true },
      });
    const convTenantMap = new Map<string, string[]>();
    for (const c of conversationsByTenant) {
      if (!convTenantMap.has(c.tenantId)) convTenantMap.set(c.tenantId, []);
      convTenantMap.get(c.tenantId)!.push(c.id);
    }
    const convIdToTenant = new Map(conversationsByTenant.map((c) => [c.id, c.tenantId]));
    const messagesByTenant = new Map<string, number>();
    for (const m of msgAggs) {
      const t = convIdToTenant.get(m.conversationId);
      if (t) messagesByTenant.set(t, (messagesByTenant.get(t) ?? 0) + m._count._all);
    }

    const actionsByTenant = new Map<string, number>();
    for (const a of actionAggs) {
      actionsByTenant.set(a.tenantId, a._count._all);
    }

    const costByTenant = new Map<string, { usd: number; questions: number }>(
      costAggs.map((c: any) => [
        c.tenantId,
        { usd: Number(c._sum.costMicroUsd ?? 0n) / 1_000_000, questions: c._sum.messages ?? 0 },
      ]),
    );
    const capUsd = this.tiers.monthlyCostCapUsd();
    const tenantRows = tenants.map((t: any) => {
      const messages = messagesByTenant.get(t.id) ?? 0;
      const actions = actionsByTenant.get(t.id) ?? 0;
      const cost = costByTenant.get(t.id) ?? { usd: 0, questions: 0 };
      return {
        tenantId: t.id,
        name: t.name,
        plan: t.plan,
        subscriptionStatus: t.subscriptionStatus,
        activeConversations: (convTenantMap.get(t.id) ?? []).length,
        messages,
        actions,
        questions: cost.questions,
        costUsd: Number(cost.usd.toFixed(4)),
        costCapTriggered: cost.usd >= capUsd,
        // The receptionist's AI message count this month (the copilot no
        // longer adds to it).
        receptionistCounter: aiUsageThisMonth(t),
      };
    });
    tenantRows.sort((a, b) => b.messages - a.messages);

    return {
      month: yyyymm,
      totalTenants: tenantRows.length,
      totalMessages: tenantRows.reduce((s, r) => s + r.messages, 0),
      totalActions: tenantRows.reduce((s, r) => s + r.actions, 0),
      totalCostUsd: Number(tenantRows.reduce((s, r) => s + r.costUsd, 0).toFixed(4)),
      tenants: tenantRows,
    };
  }
}
