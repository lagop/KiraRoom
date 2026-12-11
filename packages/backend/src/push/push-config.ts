/**
 * Web push (VAPID) settings, from the environment. Optional: without both
 * keys push is off -- the config endpoint says enabled:false, the panel hides
 * its section and nothing is sent or thrown.
 *
 * Generate a pair once per environment with `npx web-push generate-vapid-keys`
 * and keep it: a new pair orphans every device already subscribed.
 */
export const DEFAULT_VAPID_SUBJECT = "mailto:info@kiraroom.com";

export interface PushConfig {
  enabled: boolean;
  publicKey: string | null;
  privateKey: string | null;
  subject: string;
}

export function pushConfigFrom(get: (key: string) => string | undefined): PushConfig {
  const publicKey = (get("VAPID_PUBLIC_KEY") ?? "").trim() || null;
  const privateKey = (get("VAPID_PRIVATE_KEY") ?? "").trim() || null;
  const subject = (get("VAPID_SUBJECT") ?? "").trim() || DEFAULT_VAPID_SUBJECT;
  return { enabled: !!publicKey && !!privateKey, publicKey, privateKey, subject };
}
