import { Controller, Get, NotFoundException, Param, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import { Roles } from "../../auth/decorators/roles.decorator";
import { Public } from "../../auth/decorators/public.decorator";
import { ReferralRewardsService } from "../services/referral-rewards.service";

/** «Recomienda un salón»: the owner's link, and who it belongs to for the signup form. */
@ApiTags("Referrals")
@Controller("referrals")
@UseGuards(JwtAuthGuard, RolesGuard)
export class ReferralsController {
  constructor(private readonly referrals: ReferralRewardsService) {}

  @Get("mine")
  @Roles("owner")
  @ApiBearerAuth()
  @ApiOperation({ summary: "The salon's recommendation link and how many salons came with it" })
  mine(@Req() req: any) {
    return this.referrals.mine(req.user.tenantId);
  }

  @Get("received")
  @Roles("owner")
  @ApiBearerAuth()
  @ApiOperation({ summary: "The free month this salon gets because another one recommended KiraRoom" })
  async received(@Req() req: any) {
    return { received: await this.referrals.received(req.user.tenantId) };
  }

  @Get("code/:code")
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: "The name of the salon that recommends with this code (public)" })
  async byCode(@Param("code") code: string): Promise<{ salonName: string }> {
    const salonName = await this.referrals.referrerName(code);
    if (!salonName) throw new NotFoundException("Unknown code");
    return { salonName };
  }
}
