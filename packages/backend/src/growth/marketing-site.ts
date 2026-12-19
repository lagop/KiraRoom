/** KiraRoom's own website (the static site at kiraroom.com), for links in emails and its calls to the API. */
export const DEFAULT_MARKETING_SITE_URL = "https://kiraroom.com";

export function marketingSiteUrl(get: (key: string) => string | undefined | null = (key) => process.env[key]): string {
  return (get("MARKETING_SITE_URL")?.trim() || DEFAULT_MARKETING_SITE_URL).replace(/\/+$/, "");
}

/** The API routes the website calls from the browser: the email form, its confirmation and its unsubscribe. */
export const MARKETING_SITE_PATHS = ["/api/v1/public/leads"] as const;

/**
 * Whether a browser request from KiraRoom's website may go through. Only
 * its own routes: the website has no session and no business with the rest
 * of the API, so it is not in the general allow-list (which sends cookies).
 */
export function marketingSiteRequest(
  req: { path?: string; url?: string; headers?: Record<string, unknown> },
  site: string = marketingSiteUrl(),
): boolean {
  const origin = req.headers?.origin;
  if (typeof origin !== "string") return false;
  const path = (req.path ?? req.url ?? "").split("?")[0];
  if (!MARKETING_SITE_PATHS.some((p) => path === p || path.startsWith(`${p}/`))) return false;
  const own = site.toLowerCase();
  return origin === own || origin === own.replace("://", "://www.");
}
