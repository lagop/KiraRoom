import { salonPublicUrlFromEnv } from "./public-url";

/** The salon's booking page with the service picked: where a cancelled client books again. */
export function rebookUrl(slug: string, serviceId?: string | null): string {
  const base = salonPublicUrlFromEnv(slug, null);
  if (!serviceId) return base;
  const url = new URL(base);
  url.searchParams.set("serviceId", serviceId);
  return url.toString();
}
