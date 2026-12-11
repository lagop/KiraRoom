import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Req } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Roles, SALON_TEAM } from "../auth/decorators/roles.decorator";
import { readRefreshCookie } from "../auth/sessions/refresh-cookie";
import { AllowWhenReadOnly } from "../common/decorators/allow-when-read-only.decorator";
import { NotDuringSupport } from "../common/decorators/not-during-support.decorator";
import { PushEndpointDto, PushSubscribeDto } from "./dto/push-subscription.dto";
import { PushService, PushUser } from "./push.service";

/**
 * "Avisos en este dispositivo" (Ajustes > Seguridad): web push for the team.
 *
 * Under /auth because the panel's session cookie (kr_session) is sent only
 * to /api/v1/auth/*: turning a device on records which browser session did
 * it, so signing out of that browser -- or a remote sign-out of it -- stops
 * its notices. The device is named by its push endpoint in the body, never
 * in the URL (it is personal data, and URLs end up in logs).
 */
@ApiTags("push")
@ApiBearerAuth()
@Controller("auth/push")
@Roles(...SALON_TEAM)
export class PushController {
  constructor(
    private readonly push: PushService,
    private readonly jwt: JwtService,
  ) {}

  @Get("config")
  @AllowWhenReadOnly()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: "Whether web push is available, and its public (VAPID) key" })
  config() {
    return this.push.publicConfig();
  }

  @Post("subscriptions/current")
  @HttpCode(HttpStatus.OK)
  @AllowWhenReadOnly()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: "This device's notice choices, or null when it gets none" })
  async current(@CurrentUser() user: PushUser, @Body() dto: PushEndpointDto) {
    return { subscription: await this.push.current(user, dto.endpoint) };
  }

  @NotDuringSupport()
  @Put("subscriptions")
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: "Turn notices on for this device, or change its choices" })
  async subscribe(@CurrentUser() user: PushUser, @Body() dto: PushSubscribeDto, @Req() req: Request) {
    const preferences = await this.push.subscribe(user, dto, this.sessionIdOf(req, user));
    return { subscription: { ...preferences, deviceLabel: dto.deviceLabel?.trim() || null } };
  }

  @Post("subscriptions/remove")
  @HttpCode(HttpStatus.OK)
  @AllowWhenReadOnly()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: "Turn notices off for this device" })
  unsubscribe(@CurrentUser() user: PushUser, @Body() dto: PushEndpointDto) {
    return this.push.unsubscribe(user, dto.endpoint);
  }

  @NotDuringSupport()
  @Post("test")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: "Send a test notice to this device" })
  test(@CurrentUser() user: PushUser, @Body() dto: PushEndpointDto) {
    return this.push.sendTest(user, dto.endpoint);
  }

  /** The browser session (AuthSession id) of this request's refresh cookie, if it is this user's. */
  private sessionIdOf(req: Request, user: PushUser): string | null {
    const token = readRefreshCookie(req, "staff");
    if (!token) return null;
    try {
      const payload = this.jwt.verify<{ sub?: string; sid?: string }>(token, { secret: process.env.JWT_REFRESH_SECRET });
      return payload?.sub === user.id && typeof payload.sid === "string" ? payload.sid : null;
    } catch {
      return null;
    }
  }
}
