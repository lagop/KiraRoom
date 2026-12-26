import { clientText as t } from "../translations/client-texts";

/**
 * The lock on an account after wrong passwords or codes, shared by the sign-in
 * (auth.service.ts) and by whatever asks for them again inside a session
 * (two-factor.service.ts).
 */
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MS = 30 * 60 * 1000;

export function lockedMessage(lockedUntil: Date, now: number = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((lockedUntil.getTime() - now) / 60000));
  // One sentence for a single minute and one for several: a plural is not the same letter in every language.
  if (minutes === 1) return t("auth.error.lockedOneMinute", { minutes });
  return t("auth.error.lockedMinutes", { minutes });
}

/**
 * The write for one more failed attempt (password or code). A lock that has
 * already run out starts the count again; otherwise the attempts stayed at 5
 * after the 30 minutes and the next slip locked the account straight away.
 */
export function failedAttemptUpdate(
  user: { loginAttempts: number; lockedUntil: Date | null },
  now: number = Date.now(),
  maxAttempts: number = MAX_LOGIN_ATTEMPTS,
): { loginAttempts: number | { increment: number }; lockedUntil: Date | null } {
  const lockExpired = Boolean(user.lockedUntil && user.lockedUntil.getTime() <= now);
  const before = lockExpired ? 0 : user.loginAttempts;
  return {
    // An increment, so two wrong passwords at once both count; after an
    // expired lock the count starts again at this one.
    loginAttempts: lockExpired ? 1 : { increment: 1 },
    lockedUntil: before >= maxAttempts - 1 ? new Date(now + LOCKOUT_MS) : null,
  };
}
