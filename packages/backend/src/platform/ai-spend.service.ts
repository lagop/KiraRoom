import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import type { UserRole } from "@prisma/client";
import { PrismaService } from "../common/prisma/prisma.service";
import { RedisService } from "../common/cache/redis.service";
import { OpsAlertService } from "../common/ops-alerts/ops-alert.service";
import { MonitoredJob } from "../common/ops-alerts/ops-alert-sink";
import { runUnscoped } from "../common/tenancy/tenant.context";
import { usagePeriod } from "../common/telemetry/llm-usage.service";
import { AuditLogService } from "../saas/audit-log.service";
import {
  AI_SPEND_ALERT_PERCENTS,
  AI_SPEND_DEFAULT_LIMIT_USD,
  aiSpendTotals,
  formatUsd,
  reachedPercents,
  type AiSpendRow,
} from "./ai-spend";

/** What the console shows. */
export interface AiSpendSummary {
  /** YYYY-MM (UTC). */
  period: string;
  spentUsd: number;
  calls: number;
  limitUsd: number;
  /** Whether the limit was typed in the console (else the default). */
  limitSet: boolean;
  percent: number;
  byModel: Array<{ model: string; calls: number; usd: number | null }>;
  topSalons: Array<{ tenantId: string; name: string; usd: number }>;
  unpricedModels: string[];
  updatedAt: string | null;
  updatedBy: string | null;
}

interface Actor {
  id: string;
  role: string;
}

/** Keeps the "already warned" marks past the end of the month. */
const ALERT_MARK_TTL_SECONDS = 40 * 86_400;

/**
 * Watches the platform's AI spend against the monthly limit set in
 * Anthropic's console (typed again in KiraRoom's console), and emails
 * admin@kiraroom.net (OpsAlertService) once at 50 %, 80 % and 100 % of it,
 * so the limit can be raised before Anthropic stops every AI call. Checked
 * every hour.
 */
@Injectable()
export class AiSpendService {
  private readonly logger = new Logger(AiSpendService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly alerts: OpsAlertService,
    private readonly auditLog: AuditLogService,
  ) {}

  private async config(): Promise<{ limitUsd: number; limitSet: boolean; updatedAt: string | null; updatedBy: string | null }> {
    const row = await this.prisma.platformAiSpendConfig.findUnique({ where: { id: "global" } });
    return {
      limitUsd: row?.monthlyLimitUsd ?? AI_SPEND_DEFAULT_LIMIT_USD,
      limitSet: !!row,
      updatedAt: row?.updatedAt?.toISOString() ?? null,
      updatedBy: row?.updatedBy ?? null,
    };
  }

  private async rows(period: string): Promise<AiSpendRow[]> {
    const rows = await runUnscoped(() =>
      this.prisma.tenantLlmUsage.findMany({
        where: { period },
        select: {
          tenantId: true,
          model: true,
          calls: true,
          inputTokens: true,
          outputTokens: true,
          cachedInputTokens: true,
          cacheWriteTokens: true,
        },
      }),
    );
    return rows.map((r) => ({
      tenantId: r.tenantId,
      model: r.model,
      calls: r.calls,
      inputTokens: Number(r.inputTokens),
      outputTokens: Number(r.outputTokens),
      cachedInputTokens: Number(r.cachedInputTokens),
      cacheWriteTokens: Number(r.cacheWriteTokens),
    }));
  }

  async summary(now: Date = new Date()): Promise<AiSpendSummary> {
    const period = usagePeriod(now);
    const [cfg, rows] = await Promise.all([this.config(), this.rows(period)]);
    const totals = aiSpendTotals(rows);
    const top = totals.byTenant.slice(0, 5);
    const tenants = top.length
      ? await runUnscoped(() =>
          this.prisma.tenant.findMany({ where: { id: { in: top.map((t) => t.tenantId) } }, select: { id: true, name: true } }),
        )
      : [];
    const names = new Map(tenants.map((t) => [t.id, t.name]));
    return {
      period,
      spentUsd: totals.spentUsd,
      calls: totals.calls,
      limitUsd: cfg.limitUsd,
      limitSet: cfg.limitSet,
      percent: cfg.limitUsd > 0 ? (totals.spentUsd / cfg.limitUsd) * 100 : 0,
      byModel: totals.byModel,
      topSalons: top.map((t) => ({ ...t, name: names.get(t.tenantId) ?? t.tenantId })),
      unpricedModels: totals.unpricedModels,
      updatedAt: cfg.updatedAt,
      updatedBy: cfg.updatedBy,
    };
  }

  async setLimit(monthlyLimitUsd: number, actor: Actor, now: Date = new Date()): Promise<AiSpendSummary> {
    const user = await this.prisma.user.findUnique({ where: { id: actor.id }, select: { email: true } });
    const before = await this.prisma.platformAiSpendConfig.findUnique({ where: { id: "global" } });
    await this.prisma.platformAiSpendConfig.upsert({
      where: { id: "global" },
      create: { id: "global", monthlyLimitUsd, updatedBy: user?.email ?? null },
      update: { monthlyLimitUsd, updatedBy: user?.email ?? null },
    });
    await this.auditLog.record("platform.ai_spend_limit.updated", {
      actorId: actor.id,
      actorRole: actor.role as UserRole,
      metadata: { monthlyLimitUsd, previous: before?.monthlyLimitUsd ?? null },
    });
    // A new limit is a new scale: the marks of this month start again, so
    // a raised limit warns again at its own 50 % / 80 %.
    const period = usagePeriod(now);
    await Promise.all(AI_SPEND_ALERT_PERCENTS.map((p) => this.redis.del(alertKey(period, p))));
    return this.summary(now);
  }

  @Cron("7 * * * *")
  @MonitoredJob("AiSpendService.hourly")
  async hourly(): Promise<number | null> {
    return this.checkAndAlert(new Date());
  }

  /**
   * Emails once for the highest alert percentage reached this month that
   * has not been sent yet (a jump from 40 % to 85 % sends the 80 % email,
   * not two). Returns the percentage sent, or null.
   */
  async checkAndAlert(now: Date = new Date()): Promise<number | null> {
    const s = await this.summary(now);
    const reached = reachedPercents(s.spentUsd, s.limitUsd);
    if (reached.length === 0) return null;
    const highest = reached[reached.length - 1];
    if (!(await this.redis.setIfAbsent(alertKey(s.period, highest), now.toISOString(), ALERT_MARK_TTL_SECONDS))) {
      return null;
    }
    const sent = await this.alerts.notify("ai_spend", alertTitle(s, highest), alertDetail(s, highest), `${s.period}:${highest}`);
    if (!sent) {
      // Try again next hour rather than lose the warning.
      await this.redis.del(alertKey(s.period, highest));
      return null;
    }
    for (const p of reached) {
      if (p !== highest) await this.redis.setIfAbsent(alertKey(s.period, p), now.toISOString(), ALERT_MARK_TTL_SECONDS);
    }
    this.logger.warn(`AI spend alert sent: ${formatUsd(s.spentUsd)} $ of ${s.limitUsd} $ (${highest} %) in ${s.period}`);
    return highest;
  }
}

export function alertKey(period: string, percent: number): string {
  return `ai-spend:alerted:${period}:${percent}`;
}

export function alertTitle(s: AiSpendSummary, percent: number): string {
  return `${formatUsd(s.spentUsd)} $ de ${s.limitUsd} $ este mes (${percent} %)`;
}

export function alertDetail(s: AiSpendSummary, percent: number): string {
  const lines = [
    `La IA de KiraRoom (recepcionista, copiloto y asistente de Ayuda) lleva gastados unos ${formatUsd(s.spentUsd)} $ en ${s.period} (UTC), ` +
      `el ${Math.floor(s.percent)} % del límite de ${s.limitUsd} $ que tienes apuntado en la consola de KiraRoom.`,
    "",
    percent >= 100
      ? "Si el límite de Anthropic es ese mismo número, Anthropic está a punto de parar TODA la IA de KiraRoom hasta el día 1, o ya la ha parado."
      : "Cuando el gasto llegue al límite que pusiste en Anthropic, Anthropic parará TODA la IA de KiraRoom hasta el día 1.",
    "",
    "Si el uso es normal (más salones o más conversaciones):",
    "  1. Sube el límite en platform.claude.com > Spend limits > Workspace limits > Monthly spend limit.",
    "  2. Pon el mismo número en la consola de KiraRoom > Ajustes > Proveedor de IA > Gasto de IA, para que los avisos sigan la cuenta.",
    "",
    "Si no esperabas este gasto, mira qué salones gastan más:",
    ...s.topSalons.map((t) => `  - ${t.name}: ${formatUsd(t.usd)} $`),
    "",
    `Llamadas a la IA este mes: ${s.calls}.`,
    "Es una estimación con los precios de lista y los tokens que apunta KiraRoom; la factura de Anthropic es la que cuenta.",
  ];
  if (s.unpricedModels.length) {
    lines.push(`Sin precio (no sumados): ${s.unpricedModels.join(", ")}.`);
  }
  return lines.join("\n");
}
