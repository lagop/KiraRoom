import { Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { UserRole } from "@prisma/client";
import { PrismaService } from "../common/prisma/prisma.service";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { SaasOwnerGuard } from "./guards/saas-owner.guard";
import { SaasOwner } from "./decorators/saas-owner.decorator";
import { AuditLogService } from "./audit-log.service";
import { SetTenantFounderDto } from "./dto/set-tenant-founder.dto";
import { TENANT_ACTIVE_WHERE } from "./saas.constants";
import { FOUNDER_PRO_PRICE_CENTS, FOUNDER_SEAT_WHERE, FOUNDER_SEATS } from "../payments/founder-price";

export const TENANT_FOUNDER_AUDIT_ACTION = "tenant.founder_price.change";

/**
 * "Salón fundador": Pro at the founder price (founder-price.ts). Given here
 * by KiraRoom before the salon chooses its plan; the checkout and a change of
 * plan read it. Not while a subscription is running: Stripe already bills the
 * price it started with, and the console would show another.
 */
@ApiTags("SaaS Management")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, SaasOwnerGuard)
@SaasOwner()
@Controller("saas")
export class TenantFounderController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  @Get("founder-seats")
  @ApiOperation({ summary: "How many salons have the founder price (SaaS Owner only)" })
  async seats(): Promise<{ taken: number; total: number; priceCents: number }> {
    return {
      taken: await this.prisma.tenant.count({ where: FOUNDER_SEAT_WHERE }),
      total: FOUNDER_SEATS,
      priceCents: FOUNDER_PRO_PRICE_CENTS,
    };
  }

  @Patch("tenants/:id/founder-price")
  @ApiOperation({ summary: "Give a salon the founder price of Pro, or take it back (SaaS Owner only)" })
  @ApiResponse({ status: 200, description: "The salon's id and its founder price" })
  @ApiResponse({ status: 409, description: "It has a subscription running, or there are no seats left" })
  async setFounder(
    @Req() req: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetTenantFounderDto,
  ): Promise<{ id: string; founderPriceCents: number | null }> {
    return this.prisma.$transaction(async (tx) => {
      // One at a time: two windows open cannot give the last seat twice.
      await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext('founder-seats'))) l`;
      const existing = await tx.tenant.findFirst({
        where: { id, ...TENANT_ACTIVE_WHERE },
        select: { id: true, slug: true, founderPriceCents: true, stripeSubscriptionId: true, subscriptionStatus: true },
      });
      if (!existing) throw new NotFoundException("Tenant not found");
      const to = dto.founder ? FOUNDER_PRO_PRICE_CENTS : null;
      // Already so: a founder's own price is kept even if the offer has changed since.
      if ((existing.founderPriceCents !== null) === dto.founder) {
        return { id, founderPriceCents: existing.founderPriceCents };
      }
      if (existing.stripeSubscriptionId && existing.subscriptionStatus !== "cancelled") {
        throw new ConflictException(
          "Este salón ya tiene una suscripción en marcha. El precio de fundador se da antes de que elija plan.",
        );
      }
      if (dto.founder && (await tx.tenant.count({ where: FOUNDER_SEAT_WHERE })) >= FOUNDER_SEATS) {
        throw new ConflictException(`Ya están dadas las ${FOUNDER_SEATS} plazas de salón fundador.`);
      }
      const updated = await tx.tenant.update({
        where: { id },
        data: { founderPriceCents: to },
        select: { id: true, founderPriceCents: true },
      });
      await this.auditLog.record(
        TENANT_FOUNDER_AUDIT_ACTION,
        {
          actorId: req.user.id,
          actorRole: req.user.role as UserRole,
          tenantId: id,
          metadata: { slug: existing.slug, from: existing.founderPriceCents, to },
        },
        tx,
      );
      return updated;
    });
  }
}
