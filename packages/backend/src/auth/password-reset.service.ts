import { BadRequestException, Injectable, Logger, Optional } from "@nestjs/common";
import { createHash, randomBytes } from "crypto";
import { PrismaService } from "../common/prisma/prisma.service";
import { EmailService } from "../notifications/services/email.service";
import { tellPasswordChanged } from "./password-notice";
import { hashPassword } from "../saas/saas.helpers";
import { sessionRevocations } from "./sessions/session-revocations";
import { AuthRateLimitsService } from "./abuse/auth-rate-limits.service";
import { normalizeEmail } from "./email-normalize";
import { clientText as t } from "../translations/client-texts";

/**
 * Password reset by email, for salon users. (Clients had accounts too;
 * they no longer do, so no reset link is sent to a client and no client
 * password is set.)
 *
 * There was none: an owner who forgot their password had no way back in
 * short of writing to support, and a client with a booking account the
 * same. Users had two unused reset columns; clients had nothing.
 *
 * - The link carries a random token; only its sha256 is stored, so a copy
 *   of the database does not hand out working links. It lasts an hour and
 *   works once.
 * - Asking for a reset says nothing about whether the address exists.
 * - A successful reset signs out every session (tokenVersion) and clears
 *   any failed-login lockout.
 * - At most 3 emails an hour to one address (counted in Redis, whatever
 *   the IP), and none while a link sent under 5 minutes ago is still
 *   valid: the form could be used to fill someone's inbox.
 * - The email is sent without waiting for the provider, so the answer
 *   takes as long whether or not the address has an account.
 */
@Injectable()
export class PasswordResetService {
  static readonly TTL_MS = 60 * 60 * 1000;
  /** A link younger than this is not replaced by a new one. */
  static readonly RESEND_GAP_MS = 5 * 60 * 1000;
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    @Optional() private readonly limits?: AuthRateLimitsService,
  ) {}

  static hash(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  /** Sends a reset link to the salon user with this email, if there is one. */
  async request(rawEmail: string, _tenantSlug?: string): Promise<void> {
    const email = normalizeEmail(rawEmail);
    if (!email) return;
    const expires = new Date(Date.now() + PasswordResetService.TTL_MS);
    const base = (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/$/, "");

    const user = await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" }, isActive: true },
      select: { id: true, email: true, firstName: true, passwordResetToken: true, passwordResetExpires: true },
    });
    if (user) {
      // A valid link created under 5 minutes ago: that email is on its way.
      const createdAt = user.passwordResetExpires
        ? user.passwordResetExpires.getTime() - PasswordResetService.TTL_MS
        : null;
      if (
        user.passwordResetToken &&
        createdAt !== null &&
        user.passwordResetExpires!.getTime() > Date.now() &&
        Date.now() - createdAt < PasswordResetService.RESEND_GAP_MS
      ) {
        return;
      }
      if (this.limits && !(await this.limits.allowPasswordResetEmail(email))) {
        this.logger.warn("password reset: hourly limit for this address reached; no email sent");
        return;
      }
      const token = randomBytes(32).toString("hex");
      await this.prisma.user.update({
        where: { id: user.id },
        data: { passwordResetToken: PasswordResetService.hash(token), passwordResetExpires: expires },
      });
      // Not awaited: waiting for the provider made the answer slower when
      // the address had an account. send() never throws.
      void this.send(user.email, user.firstName, null, `${base}/reset-password?token=${token}`);
      return;
    }
  }

  /** Sets the new password if the token is valid; signs out every session. */
  async reset(token: string, password: string): Promise<void> {
    const invalid = new BadRequestException(t("auth.error.resetLinkInvalid"));
    if (!token || token.length < 32) throw invalid;
    if (!password || password.length < 8) {
      throw new BadRequestException(t("auth.form.passwordTooShort"));
    }
    const tokenHash = PasswordResetService.hash(token);
    const live = { passwordResetToken: tokenHash, passwordResetExpires: { gt: new Date() } };
    const passwordHash = await hashPassword(password);
    const cleared = {
      passwordHash,
      passwordResetToken: null,
      passwordResetExpires: null,
      tokenVersion: { increment: 1 },
    };

    const user = await this.prisma.user.findFirst({ where: live, select: { id: true, email: true, firstName: true } });
    if (user) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { ...cleared, loginAttempts: 0, lockedUntil: null },
      });
      sessionRevocations.revoke({ userId: user.id });
      tellPasswordChanged(this.email, user, "self", this.logger);
      return;
    }
    throw invalid;
  }

  private async send(to: string, name: string | null, salon: string | null, url: string): Promise<void> {
    try {
      const sent = await this.email.sendPasswordReset({ to, name, salon, resetUrl: url });
      if (!sent.success) this.logger.warn(`password reset email not sent: ${sent.error ?? "unknown"}`);
    } catch (err) {
      this.logger.warn(`password reset email not sent: ${(err as Error).message}`);
    }
  }
}
