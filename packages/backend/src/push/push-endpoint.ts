/**
 * The push services a browser may hand us an endpoint of. The server POSTs
 * to whatever endpoint is stored, so an arbitrary URL would let any signed-in
 * user make the API call an address of their choosing (an internal service,
 * another site). Only https, and only these hosts:
 *
 * - Chrome, Edge on Android, Samsung, Opera, Brave: fcm.googleapis.com
 *   (android.googleapis.com on old subscriptions)
 * - Firefox: updates.push.services.mozilla.com
 * - Safari on iPhone/iPad (16.4+, added to the home screen) and on the Mac:
 *   web.push.apple.com
 * - Edge on Windows: *.notify.windows.com
 */
const PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
] as const;

export const MAX_ENDPOINT_LENGTH = 1024;

export function isAllowedPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > MAX_ENDPOINT_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}
