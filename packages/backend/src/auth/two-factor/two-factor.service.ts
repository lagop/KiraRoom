import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from "@nestjs/common";
import { UserRole } from "@prisma/client";
import * as bcrypt from "bcryptjs";
import { PrismaService } from "../../common/prisma/prisma.service";
import { sessionRevocations } from "../sessions/session-revocations";
import { EncryptionService } from "../../common/encryption/encryption.service";
import {
  generateRecoveryCodes,
  generateSecret,
  hashRecoveryCode,
  otpauthUrl,
  verifyCode,
} from "./totp";
import { clientText as t } from "../../translations/client-texts";
import { failedAttemptUpdate, lockedMessage } from "../account-lock";
import { EmailService } from "../../notifications/services/email.service";
import { AuditLogService } from "../../saas/audit-log.service";

export interface TwoFactorStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
}

/**
 * Two-step sign-in for panel users (owners, staff, the SaaS owner): after the
 * password, a code from an authenticator app, or one of ten recovery codes.
 *
 * Opt-in per user. Turning it on is two steps, so a mistyped QR scan cannot
 * lock anyone out: `setup` keeps a pending secret, and only a correct code
 * from the app (`enable`) makes it the account's. `setup` takes the password:
 * without it a borrowed session could put its own app on the account and shut
 * the owner out for good, since a password reset does not turn this off
 * (security audit 2026-12-26). Turning it off needs the password and a code. The secret is stored encrypted, and recovery codes
 * as hashes that are deleted once used.
 *
 * The User table had twoFactorEnabled and twoFactorSecret since its first
 * migration; nothing used them until now.
 *
 * Turning it on or off ends every session of the account (tokenVersion),
 * as a password change does: a stolen session must not outlive the owner
 * turning it on. The controller gives the browser that did it a new one.
 */
@Injectable()
export class TwoFactorService {
  private readonly logger = new Logger(TwoFactorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    // Optional so the specs that build this service by hand keep working; Nest always injects them.
    @Optional() private readonly email?: EmailService,
    @Optional() private readonly auditLog?: AuditLogService,
  ) {}

  private async user(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        role: true,
        tenantId: true,
        passwordHash: true,
        loginAttempts: true,
        lockedUntil: true,
        twoFactorEnabled: true,
        twoFactorSecret: true,
        twoFactorPendingSecret: true,
        twoFactorLastStep: true,
        twoFactorRecoveryCodes: true,
      },
    });
    if (!user) throw new UnauthorizedException();
    return user;
  }

  async status(userId: string): Promise<TwoFactorStatus> {
    const u = await this.user(userId);
    return { enabled: u.twoFactorEnabled, recoveryCodesLeft: u.twoFactorRecoveryCodes.length };
  }

  /**
   * The password, and the code when `code` is given, asked for again inside a
   * session. A wrong one counts towards the account's lock, as at sign-in and
   * in changeOwnPassword: otherwise a borrowed session could try passwords
   * here without end. Always a 400, not a 401: the panel reads any 401 as an
   * expired session and would sign the user out.
   */
  async confirmIdentity(
    userId: string,
    given: { password?: string; code?: string },
    messages: { password?: string; code?: string },
    now = new Date(),
  ): Promise<void> {
    const u = await this.user(userId);
    if (u.lockedUntil && u.lockedUntil > now) {
      throw new BadRequestException(lockedMessage(u.lockedUntil, now.getTime()));
    }
    const wrong = async (message: string): Promise<never> => {
      await this.prisma.user.update({ where: { id: userId }, data: failedAttemptUpdate(u, now.getTime()) });
      throw new BadRequestException(message);
    };
    if (messages.password !== undefined && !(await bcrypt.compare(given.password ?? "", u.passwordHash))) {
      await wrong(messages.password);
    }
    if (messages.code !== undefined && !(await this.verifyForLogin(userId, given.code ?? "", now))) {
      await wrong(messages.code);
    }
    // The count starts again only once everything the account has was given:
    // the password alone would otherwise clear the wrong codes before it.
    const complete = messages.password !== undefined && (messages.code !== undefined || !u.twoFactorEnabled);
    if (complete && (u.loginAttempts > 0 || u.lockedUntil)) {
      await this.prisma.user.update({ where: { id: userId }, data: { loginAttempts: 0, lockedUntil: null } });
    }
  }

  /** A new secret for the authenticator app (needs the password); it counts only after `enable`. */
  async setup(userId: string, password: string, now = new Date()): Promise<{ secret: string; otpauthUrl: string }> {
    const u = await this.user(userId);
    if (u.twoFactorEnabled) throw new ConflictException(t("auth.twoFactor.alreadyOn"));
    await this.confirmIdentity(userId, { password }, { password: t("auth.twoFactor.passwordWrong") }, now);
    const secret = generateSecret();
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorPendingSecret: this.encryption.encrypt(secret) },
    });
    return { secret, otpauthUrl: otpauthUrl(secret, u.email) };
  }

  /** Confirms the app with its first code; returns the recovery codes, shown once. */
  async enable(userId: string, code: string, now = new Date()): Promise<{ recoveryCodes: string[] }> {
    const u = await this.user(userId);
    if (u.twoFactorEnabled) throw new ConflictException(t("auth.twoFactor.alreadyOn"));
    if (!u.twoFactorPendingSecret) throw new BadRequestException(t("auth.twoFactor.startAgain"));
    const secret = this.encryption.decrypt(u.twoFactorPendingSecret);
    const step = verifyCode(secret, code, now);
    if (step === null) throw new BadRequestException(t("auth.twoFactor.codeWrongTryCurrent"));

    const recoveryCodes = generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabled: true,
        twoFactorSecret: u.twoFactorPendingSecret,
        twoFactorPendingSecret: null,
        twoFactorLastStep: step,
        twoFactorRecoveryCodes: recoveryCodes.map(hashRecoveryCode),
        tokenVersion: { increment: 1 },
      },
    });
    sessionRevocations.revoke({ userId });
    this.tell(u, "on");
    return { recoveryCodes };
  }

  /** Off again: the password and a current code (or a recovery code). */
  async disable(userId: string, password: string, code: string, now = new Date()): Promise<TwoFactorStatus> {
    const u = await this.user(userId);
    if (!u.twoFactorEnabled) return { enabled: false, recoveryCodesLeft: 0 };
    await this.confirmIdentity(
      userId,
      { password, code },
      { password: t("auth.twoFactor.passwordWrong"), code: t("auth.twoFactor.codeWrong") },
      now,
    );
    await this.turnOff(userId);
    this.tell(u, "off");
    return { enabled: false, recoveryCodesLeft: 0 };
  }

  private async turnOff(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorPendingSecret: null,
        twoFactorLastStep: null,
        twoFactorRecoveryCodes: [],
        tokenVersion: { increment: 1 },
      },
    });
    sessionRevocations.revoke({ userId });
  }

  /**
   * The platform owner turns it off for someone of a salon's team who lost
   * the phone and the recovery codes (or was shut out by someone else's app).
   * There was no way back into such an account. The password still stands, the
   * reason goes to the audit log and the person is told by email. Never for a
   * platform owner's account.
   */
  async resetForSalonUser(
    userId: string,
    actor: { id: string; role: string },
    reason: string,
  ): Promise<TwoFactorStatus> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, firstName: true, role: true, tenantId: true, twoFactorEnabled: true },
    });
    if (!u || u.role === UserRole.saas_owner) throw new NotFoundException("Usuario no encontrado");
    if (!u.twoFactorEnabled) throw new ConflictException(t("auth.twoFactor.notOn"));
    // Recorded first: without a trace it is not done.
    await this.auditLog?.record("user.two_factor_reset", {
      actorId: actor.id,
      actorRole: actor.role as UserRole,
      tenantId: u.tenantId,
      metadata: { userId, reason: reason.trim() },
    });
    await this.turnOff(userId);
    this.tell(u, "reset");
    return { enabled: false, recoveryCodesLeft: 0 };
  }

  /** The account's owner hears of the change by email; a failure to send does not undo it. */
  private tell(u: { email: string; firstName: string | null }, change: "on" | "off" | "reset"): void {
    void this.email
      ?.sendTwoFactorChanged({ to: u.email, name: u.firstName, change })
      .catch((err: Error) => this.logger.warn(`Two-step verification notice not sent: ${err.message}`));
  }

  /** Ten fresh recovery codes, replacing the old ones; needs a current code. */
  async regenerateRecoveryCodes(userId: string, code: string, now = new Date()): Promise<{ recoveryCodes: string[] }> {
    const u = await this.user(userId);
    if (!u.twoFactorEnabled) throw new BadRequestException(t("auth.twoFactor.notOn"));
    await this.confirmIdentity(userId, { code }, { code: t("auth.twoFactor.codeWrong") }, now);
    const recoveryCodes = generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorRecoveryCodes: recoveryCodes.map(hashRecoveryCode) },
    });
    return { recoveryCodes };
  }

  /**
   * Whether `code` is the app's current code or an unused recovery code. A
   * code that matches is spent: the step is remembered, the recovery code
   * deleted. The update is conditional on what was read, so two requests
   * with the same code cannot both pass.
   */
  async verifyForLogin(userId: string, code: string, now = new Date()): Promise<boolean> {
    const u = await this.user(userId);
    if (!u.twoFactorEnabled || !u.twoFactorSecret || typeof code !== "string") return false;

    const step = verifyCode(this.encryption.decrypt(u.twoFactorSecret), code, now, u.twoFactorLastStep);
    if (step !== null) {
      const { count } = await this.prisma.user.updateMany({
        where: { id: userId, twoFactorLastStep: u.twoFactorLastStep },
        data: { twoFactorLastStep: step },
      });
      return count === 1;
    }

    const hash = hashRecoveryCode(code);
    if (!u.twoFactorRecoveryCodes.includes(hash)) return false;
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId, twoFactorRecoveryCodes: { has: hash } },
      data: { twoFactorRecoveryCodes: u.twoFactorRecoveryCodes.filter((h) => h !== hash) },
    });
    return count === 1;
  }
}
