import { Body, Controller, Get, Put, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { AiSpendService, AiSpendSummary } from "./ai-spend.service";
import { UpdateAiSpendLimitDto } from "./ai-spend.dto";

interface AuthedRequest {
  user: { id: string; role: string };
}

/** The month's AI spend and the limit it is warned against, for the saas_owner only. */
@ApiTags("platform-ai-spend")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("platform/ai-spend")
export class AiSpendController {
  constructor(private readonly service: AiSpendService) {}

  @Get()
  @Roles("saas_owner")
  get(): Promise<AiSpendSummary> {
    return this.service.summary();
  }

  @Put("limit")
  @Roles("saas_owner")
  setLimit(@Req() req: AuthedRequest, @Body() body: UpdateAiSpendLimitDto): Promise<AiSpendSummary> {
    return this.service.setLimit(body.monthlyLimitUsd, { id: req.user.id, role: req.user.role });
  }
}
