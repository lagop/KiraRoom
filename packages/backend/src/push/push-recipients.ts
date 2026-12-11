import type { PushEvent, PushScope } from "./push-message";

export const PUSH_MANAGER_ROLES = ["owner", "admin"] as const;

export function isPushManager(role: string | null | undefined): boolean {
  return (PUSH_MANAGER_ROLES as readonly string[]).includes(role ?? "");
}

export interface PushSubscriptionRow {
  id: string;
  userId: string;
  events: string[];
  salonWide: boolean;
  showDetails: boolean;
  sessionId: string | null;
  tokenVersion: number;
  user: { role: string; isActive: boolean; tokenVersion: number } | null;
}

export interface SessionState {
  subjectId: string;
  revokedAt: Date | null;
  expiresAt: Date;
}

export interface RecipientInput {
  subscriptions: PushSubscriptionRow[];
  kind: PushEvent;
  /** Users whose professional does the appointment (or one of its services). */
  ownUserIds: ReadonlySet<string>;
  /** Who made the change: never told of her own doing. Null for a client or the system. */
  actorUserId?: string | null;
  /** The AuthSessions the subscriptions name, by id (missing = purged = ended). */
  sessions: ReadonlyMap<string, SessionState>;
  now: Date;
}

export interface RecipientPlan {
  send: Array<{ subscription: PushSubscriptionRow; scope: PushScope }>;
  /** Subscriptions whose account or session has ended: deleted, never sent to. */
  stale: string[];
}

/**
 * Which devices hear of an appointment event, and which subscriptions are
 * dead.
 *
 * - A device is dead when its user is gone or deactivated, every session of
 *   the account ended after it was turned on (tokenVersion: logout
 *   everywhere, a new password), or the browser session that turned it on
 *   ended or was revoked (sign-out of that browser, a remote sign-out).
 * - The person who made the change is never told.
 * - Only the events the device asked for.
 * - A professional hears of her own appointments (she does it or one of its
 *   services). Owner and admins too, and of everyone's when that device has
 *   "toda la agenda del salón" on; a professional's device never does.
 */
export function pickPushRecipients(input: RecipientInput): RecipientPlan {
  const plan: RecipientPlan = { send: [], stale: [] };
  for (const sub of input.subscriptions) {
    if (!isLive(sub, input.sessions, input.now)) {
      plan.stale.push(sub.id);
      continue;
    }
    if (input.actorUserId && sub.userId === input.actorUserId) continue;
    if (!sub.events.includes(input.kind)) continue;
    if (input.ownUserIds.has(sub.userId)) {
      plan.send.push({ subscription: sub, scope: "own" });
    } else if (sub.salonWide && isPushManager(sub.user?.role)) {
      plan.send.push({ subscription: sub, scope: "salon" });
    }
  }
  return plan;
}

function isLive(sub: PushSubscriptionRow, sessions: ReadonlyMap<string, SessionState>, now: Date): boolean {
  if (!sub.user || !sub.user.isActive) return false;
  if (sub.user.tokenVersion !== sub.tokenVersion) return false;
  if (sub.sessionId) {
    const session = sessions.get(sub.sessionId);
    if (!session || session.revokedAt || session.expiresAt.getTime() <= now.getTime()) return false;
    if (session.subjectId !== sub.userId) return false;
  }
  return true;
}
