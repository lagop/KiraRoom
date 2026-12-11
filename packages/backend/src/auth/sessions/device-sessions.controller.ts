import { Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { UserRole } from "@prisma/client";
import { CurrentUser } from "../decorators/current-user.decorator";
import { Roles } from "../decorators/roles.decorator";
import { SignedIn } from "../decorators/signed-in.decorator";
import { AllowWhenReadOnly } from "../../common/decorators/allow-when-read-only.decorator";
import { NotDuringSupport } from "../../common/decorators/not-during-support.decorator";
import { DeviceSessionsService, SessionActor } from "./device-sessions.service";

/** Panel accounts only: a salon's clients have no accounts. */
function panelOnly(user: { role: string }) {
  if (user.role === UserRole.client) throw new ForbiddenException();
}

/**
 * «Tus dispositivos» in Ajustes > Seguridad: where this account is signed in,
 * and signing a device out (a lost phone, a shared computer). Not from a
 * support session: the platform owner does not see or end the owner's
 * devices (audit 8 D1: passwords, 2FA and sessions are the owner's).
 */
@ApiTags("Authentication")
@ApiBearerAuth()
@NotDuringSupport()
@Controller("auth/sessions")
export class MySessionsController {
  constructor(private readonly deviceSessions: DeviceSessionsService) {}

  @Get()
  @SignedIn()
  @AllowWhenReadOnly()
  @ApiOperation({ summary: "The signed-in user's open sessions (devices); this one is marked current" })
  async list(@CurrentUser() user: SessionActor) {
    panelOnly(user);
    return this.deviceSessions.listOwn(user);
  }

  @Delete(":id")
  @SignedIn()
  @AllowWhenReadOnly()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Sign one of my devices out (its refresh token stops now, its access token within 15 min)" })
  async end(@CurrentUser() user: SessionActor, @Param("id", ParseUUIDPipe) id: string) {
    panelOnly(user);
    return this.deviceSessions.endOwn(user, id);
  }
}

/**
 * «Cerrar sesión en sus dispositivos» on the team screen: the salon's
 * management (owner, admin) sees and ends the sessions of a professional of
 * its own team. Tenant-scoped through the professional; never the salon's
 * main account, an admin or the platform owner.
 */
@ApiTags("Admin - Professionals")
@ApiBearerAuth()
@Roles(UserRole.owner, UserRole.admin)
@NotDuringSupport()
@Controller("admin/professionals/:professionalId/sessions")
export class TeamSessionsController {
  constructor(private readonly deviceSessions: DeviceSessionsService) {}

  @Get()
  @AllowWhenReadOnly()
  @ApiOperation({ summary: "A team member's open sessions (devices)" })
  async list(@CurrentUser() user: SessionActor, @Param("professionalId", ParseUUIDPipe) professionalId: string) {
    return this.deviceSessions.listMember(user, professionalId);
  }

  @Delete()
  @AllowWhenReadOnly()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Sign a team member out of every device (she keeps her access)" })
  async endAll(@CurrentUser() user: SessionActor, @Param("professionalId", ParseUUIDPipe) professionalId: string) {
    return this.deviceSessions.endMemberSessions(user, professionalId);
  }

  @Delete(":id")
  @AllowWhenReadOnly()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Sign a team member out of one device" })
  async endOne(
    @CurrentUser() user: SessionActor,
    @Param("professionalId", ParseUUIDPipe) professionalId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.deviceSessions.endMemberSession(user, professionalId, id);
  }
}
