import { randomUUID } from "crypto";
import { Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PrismaService } from "../../common/prisma/prisma.service";
import { MonitoredJob } from "../../common/ops-alerts/ops-alert-sink";

/**
 * How long the refresh token a rotation replaced keeps working, and only to
 * get an access token (no new refresh token). Two tabs share the cookie and
 * may refresh at the same moment: the first rotates it, the second arrives
 * with the old one a few milliseconds later and must not be taken for a
 * stolen copy.
 */
export const ROTATION_GRACE_MS = 60_000;

/** Keep ended sessions this long before deleting them, for diagnosis. */
const PURGE_AFTER_MS = 24 * 60 * 60 * 1000;

export type SessionSubject = { id: string; type: "user" | "client" };

/** What a new session records about the device it was opened on. */
export interface SessionStartMeta {
  /** Signed in from the installed app: the long session (see session-lifetime.ts). */
  longLived?: boolean;
  /** «iPhone · app» (device-label.ts). */
  deviceLabel?: string | null;
  /** The account's tokenVersion now (see AuthSession.tokenVersion). */
  tokenVersion?: number | null;
}

export type RotationOutcome =
  /** Issue a new refresh token carrying this jti, for the session's lifetime. */
  | { kind: "rotated"; jti: string; longLived?: boolean }
  /** The previous token, inside the grace window: an access token only. */
  | { kind: "grace" };

/** A session as «Tus dispositivos» lists it. */
export interface DeviceSession {
  id: string;
  deviceLabel: string | null;
  /** Opened from the installed app (the long session). */
  app: boolean;
  createdAt: Date;
  /** The last refresh, or the sign-in when there was none yet. */
  lastUsedAt: Date;
  expiresAt: Date;
}

/**
 * Refresh-token rotation. Each signed-in browser or device is one
 * AuthSession; its refresh token carries the session id (`sid`) and the
 * current rotation (`jti`). A refresh swaps the jti, so a refresh token works
 * once. If a replaced one comes back after the grace window, someone kept a
 * copy: the session is revoked and both the thief and the owner must sign in
 * again (the owner's next refresh fails too, which is the point).
 *
 * Logging out and changing the password still end every session through
 * `tokenVersion`; this table adds per-session rotation on top, and the list
 * of devices a person (or the salon's management, for its team) can sign out.
 */
@Injectable()
export class AuthSessionsService {
  private readonly logger = new Logger(AuthSessionsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async start(
    subject: SessionSubject,
    expiresAt: Date,
    meta: SessionStartMeta = {},
  ): Promise<{ sid: string; jti: string }> {
    const jti = randomUUID();
    const session = await this.prisma.authSession.create({
      data: {
        subjectId: subject.id,
        subjectType: subject.type,
        currentJti: jti,
        expiresAt,
        longLived: meta.longLived === true,
        deviceLabel: meta.deviceLabel ?? null,
        lastUsedAt: new Date(),
        tokenVersion: meta.tokenVersion ?? null,
      },
      select: { id: true },
    });
    return { sid: session.id, jti };
  }

  /**
   * Swaps the session's jti and moves its end: to `expiresAt` for a
   * browser's session, to `longLivedExpiresAt` (when given) for the
   * installed app's, so the app's session slides on every use.
   */
  async rotate(
    sid: string,
    jti: string,
    expiresAt: Date,
    now = new Date(),
    longLivedExpiresAt?: Date,
  ): Promise<RotationOutcome> {
    const longLived = await this.isLongLived(sid);
    const next = randomUUID();
    // Conditional on the jti, so of two simultaneous refreshes exactly one
    // rotates; the other finds its jti as previousJti and gets the grace path.
    const { count } = await this.prisma.authSession.updateMany({
      where: { id: sid, currentJti: jti, revokedAt: null, expiresAt: { gt: now } },
      data: {
        previousJti: jti,
        currentJti: next,
        rotatedAt: now,
        lastUsedAt: now,
        expiresAt: longLived && longLivedExpiresAt ? longLivedExpiresAt : expiresAt,
      },
    });
    if (count === 1) return { kind: "rotated", jti: next, longLived };

    const session = await this.prisma.authSession.findUnique({ where: { id: sid } });
    if (!session || session.revokedAt || session.expiresAt <= now) {
      throw new UnauthorizedException("Invalid refresh token");
    }
    if (
      session.previousJti === jti &&
      session.rotatedAt &&
      now.getTime() - session.rotatedAt.getTime() <= ROTATION_GRACE_MS
    ) {
      return { kind: "grace" };
    }

    await this.prisma.authSession.update({ where: { id: sid }, data: { revokedAt: now } });
    this.logger.warn(
      `Refresh token reused for session ${sid} (${session.subjectType} ${session.subjectId}): session revoked`,
    );
    throw new UnauthorizedException("Invalid refresh token");
  }

  async revoke(sid: string): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { id: sid, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Whether the session was opened from the installed app (the long session). */
  async isLongLived(sid: string): Promise<boolean> {
    const row = await this.prisma.authSession.findUnique({ where: { id: sid }, select: { longLived: true } });
    return row?.longLived === true;
  }

  /**
   * A panel user's sessions that can still renew: not revoked, not expired,
   * and started under the account's current tokenVersion (a logout
   * everywhere or a new password ended the others, whose rows stay until
   * they expire). The most recently used first.
   */
  async listForUser(userId: string, tokenVersion: number, now = new Date()): Promise<DeviceSession[]> {
    const rows = await this.prisma.authSession.findMany({
      where: {
        subjectId: userId,
        subjectType: "user",
        revokedAt: null,
        expiresAt: { gt: now },
        OR: [{ tokenVersion: null }, { tokenVersion }],
      },
      select: {
        id: true,
        deviceLabel: true,
        longLived: true,
        createdAt: true,
        rotatedAt: true,
        lastUsedAt: true,
        expiresAt: true,
      },
      take: 100,
    });
    return rows
      .map((r) => ({
        id: r.id,
        deviceLabel: r.deviceLabel ?? null,
        app: r.longLived === true,
        createdAt: r.createdAt,
        lastUsedAt: r.lastUsedAt ?? r.rotatedAt ?? r.createdAt,
        expiresAt: r.expiresAt,
      }))
      .sort((a, b) => b.lastUsedAt.getTime() - a.lastUsedAt.getTime());
  }

  /**
   * Ends one of this panel user's sessions: its refresh token stops working
   * now, its access token within its 15 minutes. False when the session is
   * not one of theirs (or already ended).
   */
  async revokeForUser(userId: string, sid: string, now = new Date()): Promise<boolean> {
    const { count } = await this.prisma.authSession.updateMany({
      where: { id: sid, subjectId: userId, subjectType: "user", revokedAt: null },
      data: { revokedAt: now },
    });
    return count === 1;
  }

  /** Ends every session of this panel user; how many there were. */
  async revokeAllForUser(userId: string, now = new Date()): Promise<number> {
    const { count } = await this.prisma.authSession.updateMany({
      where: { subjectId: userId, subjectType: "user", revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });
    return count;
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  @MonitoredJob("AuthSessionsService.purgeEnded")
  async purgeEnded(now = new Date()): Promise<void> {
    const before = new Date(now.getTime() - PURGE_AFTER_MS);
    const { count } = await this.prisma.authSession.deleteMany({
      where: { OR: [{ expiresAt: { lt: before } }, { revokedAt: { lt: before } }] },
    });
    if (count > 0) this.logger.log(`Deleted ${count} ended session(s)`);
  }
}
