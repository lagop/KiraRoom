import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { SaasOwner } from "../decorators/saas-owner.decorator";
import { SaasOwnerGuard } from "../guards/saas-owner.guard";
import { BriefingFacts, OwnerBriefingDataService } from "./owner-briefing-data.service";

@ApiTags("SaaS Management")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, SaasOwnerGuard)
@SaasOwner()
@Controller("saas/briefing")
export class OwnerBriefingController {
  constructor(private readonly data: OwnerBriefingDataService) {}

  /** Figures and signals only: no model call, nothing written. */
  @Get()
  @ApiOperation({ summary: "Today's figures and the salons that need a look (SaaS Owner only)" })
  get(): Promise<BriefingFacts> {
    return this.data.build(new Date());
  }
}
