import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { PrismaService } from "../../common/prisma/prisma.service";
import { AuditLogService } from "../../saas/audit-log.service";
import { AuthSessionsService, DeviceSession } from "./auth-sessions.service";
import { sessionRevocations } from "./session-revocations";
import { forgetPushForSession } from "../../push/push-sessions";

/** The signed-in panel user, as JwtStrategy puts it on the request. */
export interface SessionActor {
  id: string;
  role: string;
  tenantId: string;
  /** This device's session (the access token's sid). */
  sessionId?: string;
}

/** A session in «Tus dispositivos»: `current` is the device asking. */
export type ListedSession = Omit<DeviceSession, "createdAt" | "lastUsedAt" | "expiresAt"> & {
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  current: boolean;
};

export const SESSION_NOT_FOUND = "Esa sesión ya no está abierta.";
export const MEMBER_NOT_FOUND = "No encontramos a esa profesional en tu salón.";
export const MEMBER_NOT_TEAM =
  "Solo puedes cerrar desde aquí las sesiones de las profesionales del equipo, no las de la cuenta principal del salón.";

function listed(s: DeviceSession, currentSid?: string): ListedSession {
  return {
    id: s.id,
    deviceLabel: s.deviceLabel,
    app: s.app,
    createdAt: s.createdAt.toISOString(),
    lastUsedAt: s.lastUsedAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
    current: !!currentSid && s.id === currentSid,
  };
}

/**
 * «Tus dispositivos» (Ajustes > Seguridad) and «Cerrar sesión en sus
 * dispositivos» (the team screen): which devices a panel account is signed
 * in on, and signing one out.
 *
 * Ending a session revokes its row, so its refresh token stops working at
 * once and the device is out when its access token expires (15 minutes at
 * most); its live sockets close now (sessionRevocations, by session).
 * The salon's management ending every session of a team member also raises
 * the member's tokenVersion, so even the access tokens stop now, as when
 * their access is removed.
 *
 * Every end is written to the audit log, like the other team-access changes.
 */
@Injectable()
export class DeviceSessionsService {
  private readonly logger = new Logger(DeviceSessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: AuthSessionsService,
    @Optional() private readonly auditLog?: AuditLogService,
  ) {}

  private async tokenVersionOf(userId: string): Promise<number> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { tokenVersion: true } });
    return user?.tokenVersion ?? 0;
  }

  private async audit(actor: SessionActor, action: string, metadata: Record<string, unknown>): Promise<void> {
    if (!this.auditLog) return;
    await this.auditLog
      .record(action, {
        actorId: actor.id,
        actorRole: actor.role as UserRole,
        tenantId: actor.tenantId,
        metadata,
      })
      .catch((err) => this.logger.warn(`audit ${action} not written: ${(err as Error).message}`));
  }

  /** The caller's own open sessions, this device marked. */
  async listOwn(actor: SessionActor): Promise<ListedSession[]> {
    const rows = await this.sessions.listForUser(actor.id, await this.tokenVersionOf(actor.id));
    return rows.map((s) => listed(s, actor.sessionId));
  }

  /** Ends one of the caller's own sessions (any device, this one included). */
  async endOwn(actor: SessionActor, sessionId: string): Promise<{ ended: true; current: boolean }> {
    const label = (await this.sessions.listForUser(actor.id, await this.tokenVersionOf(actor.id))).find(
      (s) => s.id === sessionId,
    )?.deviceLabel;
    if (!(await this.sessions.revokeForUser(actor.id, sessionId))) throw new NotFoundException(SESSION_NOT_FOUND);
    sessionRevocations.revoke({ sessionId });
    // Its appointment notices stop now too (src/push), not at the next send.
    await forgetPushForSession(this.prisma as any, sessionId);
    await this.audit(actor, "auth.session_ended", { sessionId, deviceLabel: label ?? null });
    return { ended: true, current: actor.sessionId === sessionId };
  }

  /**
   * The panel account of one of the salon's team members, for its
   * management. Only within the caller's salon (another salon's professional
   * is "not found"), and only a team member's (role staff): never the salon's
   * main account, an admin, or the platform owner.
   */
  private async memberUser(actor: SessionActor, professionalId: string): Promise<{ id: string; name: string }> {
    const professional = await this.prisma.professional.findFirst({
      where: { id: professionalId, tenantId: actor.tenantId },
      select: {
        firstName: true,
        lastName: true,
        user: { select: { id: true, role: true, tenantId: true } },
      },
    });
    if (!professional) throw new NotFoundException(MEMBER_NOT_FOUND);
    const user = professional.user;
    if (!user || user.tenantId !== actor.tenantId) throw new NotFoundException(MEMBER_NOT_FOUND);
    if (user.role !== UserRole.staff) throw new BadRequestException(MEMBER_NOT_TEAM);
    return { id: user.id, name: `${professional.firstName} ${professional.lastName}`.trim() };
  }

  /** A team member's open sessions (her devices). */
  async listMember(actor: SessionActor, professionalId: string): Promise<ListedSession[]> {
    const member = await this.memberUser(actor, professionalId);
    const rows = await this.sessions.listForUser(member.id, await this.tokenVersionOf(member.id));
    return rows.map((s) => listed(s));
  }

  /** Ends one of a team member's sessions. */
  async endMemberSession(actor: SessionActor, professionalId: string, sessionId: string): Promise<{ ended: number }> {
    const member = await this.memberUser(actor, professionalId);
    if (!(await this.sessions.revokeForUser(member.id, sessionId))) throw new NotFoundException(SESSION_NOT_FOUND);
    sessionRevocations.revoke({ sessionId });
    // Its appointment notices stop now too (src/push), not at the next send.
    await forgetPushForSession(this.prisma as any, sessionId);
    await this.audit(actor, "team.session_ended", { professionalId, sessionId });
    return { ended: 1 };
  }

  /**
   * «Cerrar sesión en sus dispositivos»: every session of a team member ends
   * now (a lost phone, someone who should not be in). Her access stays: she
   * signs in again with her password.
   */
  async endMemberSessions(actor: SessionActor, professionalId: string): Promise<{ ended: number }> {
    const member = await this.memberUser(actor, professionalId);
    const ended = await this.sessions.revokeAllForUser(member.id);
    await this.prisma.user.update({ where: { id: member.id }, data: { tokenVersion: { increment: 1 } } });
    sessionRevocations.revoke({ userId: member.id });
    await this.audit(actor, "team.sessions_ended", { professionalId, sessions: ended });
    return { ended };
  }
}
