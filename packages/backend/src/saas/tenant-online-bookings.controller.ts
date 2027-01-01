import { Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { UserRole } from "@prisma/client";
import { PrismaService } from "../common/prisma/prisma.service";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { salonBookingDay, type SalonBookingDay } from "../appointments/public-booking-day";
import { SaasOwnerGuard } from "./guards/saas-owner.guard";
import { SaasOwner } from "./decorators/saas-owner.decorator";
import { AuditLogService } from "./audit-log.service";
import { SetTenantOnlineBookingsDto } from "./dto/set-tenant-online-bookings.dto";
import { TENANT_ACTIVE_WHERE } from "./saas.constants";

export const TENANT_ONLINE_BOOKINGS_AUDIT_ACTION = "tenant.online_bookings_limit.change";

/**
 * How many online bookings a salon takes in 24 hours: what it has had and its
 * limit, which the console can set when the automatic one does not fit
 * (appointments/public-booking-caps.ts). It counts from the next booking.
 */
@ApiTags("SaaS Management")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, SaasOwnerGuard)
@SaasOwner()
@Controller("saas")
export class TenantOnlineBookingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  @Get("tenants/:id/online-bookings")
  @ApiOperation({ summary: "A salon's online bookings of the last 24 hours and its limit (SaaS Owner only)" })
  @ApiResponse({ status: 404, description: "Tenant not found" })
  async day(@Param("id", ParseUUIDPipe) id: string): Promise<SalonBookingDay> {
    const existing = await this.prisma.tenant.findFirst({ where: { id, ...TENANT_ACTIVE_WHERE }, select: { id: true } });
    if (!existing) throw new NotFoundException("Salón no encontrado");
    return salonBookingDay(this.prisma, id);
  }

  @Patch("tenants/:id/online-bookings")
  @ApiOperation({ summary: "Set a salon's limit of online bookings in 24 hours, or go back to the automatic one (SaaS Owner only)" })
  @ApiResponse({ status: 200, description: "The salon's day with the new limit" })
  @ApiResponse({ status: 404, description: "Tenant not found" })
  async setLimit(
    @Req() req: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetTenantOnlineBookingsDto,
  ): Promise<SalonBookingDay> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.tenant.findFirst({
        where: { id, ...TENANT_ACTIVE_WHERE },
        select: { slug: true, publicBookingsPerDay: true },
      });
      if (!existing) throw new NotFoundException("Salón no encontrado");
      if (existing.publicBookingsPerDay === dto.perDay) return;
      await tx.tenant.update({ where: { id }, data: { publicBookingsPerDay: dto.perDay }, select: { id: true } });
      await this.auditLog.record(
        TENANT_ONLINE_BOOKINGS_AUDIT_ACTION,
        {
          actorId: req.user.id,
          actorRole: req.user.role as UserRole,
          tenantId: id,
          metadata: { slug: existing.slug, from: existing.publicBookingsPerDay, to: dto.perDay },
        },
        tx,
      );
    });
    return salonBookingDay(this.prisma, id);
  }
}
