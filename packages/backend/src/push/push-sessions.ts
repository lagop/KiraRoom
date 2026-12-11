import { Logger } from "@nestjs/common";
import { runUnscoped } from "../common/tenancy/tenant.context";

const logger = new Logger("PushSessions");

interface PushSubscriptionDeleter {
  pushSubscription: { deleteMany(args: { where: { sessionId: string } }): Promise<{ count: number }> };
}

/**
 * The browser session that turned notices on for a device ended (signing
 * out of that browser): the device stops getting them. Never throws, so a
 * sign-out is never refused over it; a row left behind is skipped at the
 * next send anyway, because its session is revoked (push-recipients.ts).
 */
export async function forgetPushForSession(prisma: PushSubscriptionDeleter, sessionId: string | null | undefined): Promise<number> {
  if (!sessionId) return 0;
  try {
    const { count } = await runUnscoped(() => prisma.pushSubscription.deleteMany({ where: { sessionId } }));
    return count;
  } catch (err) {
    logger.warn(`Push subscriptions of an ended session not removed: ${(err as Error).message}`);
    return 0;
  }
}
