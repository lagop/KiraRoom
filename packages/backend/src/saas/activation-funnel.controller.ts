import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { SaasOwnerGuard } from "./guards/saas-owner.guard";
import { SaasOwner } from "./decorators/saas-owner.decorator";
import { ActivationFunnelService } from "./activation-funnel.service";
import type { ActivationFunnel } from "./activation-funnel";

/** «Activación» in the console: signup → wizard → link → bookings → paid. */
@ApiTags("SaaS Management")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, SaasOwnerGuard)
@SaasOwner()
@Controller("platform/activation")
export class ActivationFunnelController {
  constructor(private readonly funnel: ActivationFunnelService) {}

  @Get()
  @ApiOperation({ summary: "Activation funnel by signup week (SaaS Owner only)" })
  get(): Promise<ActivationFunnel> {
    return this.funnel.build(new Date());
  }
}
