import { Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { SaasOwner } from "../saas/decorators/saas-owner.decorator";
import { SaasOwnerGuard } from "../saas/guards/saas-owner.guard";
import { AlertTestResult, MonitoringService, MonitoringStatus } from "./monitoring.service";

/** The console's "Avisos" page: what watches the platform, and whether its alerts arrive. */
@ApiTags("SaaS Management")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, SaasOwnerGuard)
@SaasOwner()
@Controller("saas/monitoring")
export class MonitoringController {
  constructor(private readonly service: MonitoringService) {}

  @Get()
  status(): Promise<MonitoringStatus> {
    return this.service.status();
  }

  /** Raises a test error and sends a test email, to see both arrive. */
  @Post("test")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 3 } })
  test(): Promise<AlertTestResult> {
    return this.service.test();
  }
}
