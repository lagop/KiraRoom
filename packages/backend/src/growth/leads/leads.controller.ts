import { Body, Controller, HttpCode, HttpStatus, Param, Post, Req } from "@nestjs/common";
import { ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength } from "class-validator";
import type { Request } from "express";
import { Public } from "../../auth/decorators/public.decorator";
import { NormalizeEmail } from "../../auth/email-normalize";
import { clientIp } from "../../common/client-ip";
import { clientText as t } from "../../translations/client-texts";
import { LeadsService } from "./leads.service";

export class RequestKitDto {
  @ApiProperty()
  @NormalizeEmail()
  @IsEmail({}, { message: t("growth.lead.emailInvalid") })
  @MaxLength(254, { message: t("growth.lead.emailInvalid") })
  email!: string;

  @ApiProperty({ description: "The checkbox next to the form" })
  @IsBoolean({ message: t("growth.lead.consentMissing") })
  consent!: boolean;

  @ApiProperty({ required: false, description: "The page's path" })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  page?: string;

  @ApiProperty({ required: false, description: "The channel she came from" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  source?: string;

  /** Hidden from people; a form-filling bot writes in it. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  website?: string;
}

/** The email form of kiraroom.com. Called from that site's pages (marketing-site.ts). */
@ApiTags("Marketing leads")
@Public()
@Controller("public/leads")
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 3_600_000, limit: 10 } })
  @ApiOperation({ summary: "Ask for the kit: sends the confirmation email" })
  request(@Body() body: RequestKitDto, @Req() req: Request): Promise<{ ok: true }> {
    if (body.website) return Promise.resolve({ ok: true });
    return this.leads.request(body, clientIp(req));
  }

  @Post("confirm/:token")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: "Confirm the email and send the kit" })
  confirm(@Param("token") token: string) {
    return this.leads.confirm(token);
  }

  @Post("unsubscribe/:token")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: "No more emails to this address (also the mail client's one-click button)" })
  unsubscribe(@Param("token") token: string) {
    return this.leads.unsubscribe(token);
  }
}
