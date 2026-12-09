import { createHash, randomBytes } from "crypto";

/** How long an email-verification link works: 48 hours. */
export const EMAIL_VERIFY_TTL_MS = 48 * 60 * 60 * 1000;

/** sha256 of an email-verification token: what is stored (S14). */
export function hashVerificationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The prisma calls minting a link needs (the client, or a mock in specs). */
export interface VerificationTokenStore {
  user: { update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown> };
}

/**
 * A new verification link for this user: only its sha256 is stored, like
 * the password-reset link, so a copy of the database confirms nothing. The
 * previous link stops working, since one token is kept per user. Used by
 * the welcome email, the panel's resend and the day-1 trial email.
 */
export async function mintEmailVerificationToken(
  prisma: VerificationTokenStore,
  userId: string,
  now: Date = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(now.getTime() + EMAIL_VERIFY_TTL_MS);
  await prisma.user.update({
    where: { id: userId },
    data: {
      emailVerificationToken: hashVerificationToken(token),
      emailVerificationExpires: expiresAt,
    },
  });
  return { token, expiresAt };
}

/** The panel page that confirms a token. */
export function verifyEmailUrl(base: string, token: string): string {
  return `${base.replace(/\/+$/, "")}/verify-email?token=${token}`;
}
