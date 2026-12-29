import { Logger } from "@nestjs/common";
import type { EmailService } from "../notifications/services/email.service";
import { realEmail } from "../common/placeholder-email";

/**
 * A panel account's password changed: its owner hears of it by email,
 * whoever did it ("self": in Seguridad or with a reset link; "salon": the
 * salon gave them another). Not awaited, and a failure to send does not undo
 * the change.
 */
export function tellPasswordChanged(
  email: Pick<EmailService, "sendPasswordChanged"> | undefined | null,
  user: { email?: string | null; firstName?: string | null },
  by: "self" | "salon",
  logger: Logger,
): void {
  const to = realEmail(user.email);
  if (!to || typeof email?.sendPasswordChanged !== "function") return;
  void Promise.resolve(email.sendPasswordChanged({ to, name: user.firstName ?? null, by })).catch((err: Error) =>
    logger.warn(`password change notice not sent: ${err.message}`),
  );
}
