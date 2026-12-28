/**
 * Google's "write a review" link for a Place ID. Needs no API access: it is
 * the link Google itself gives a business owner to share. When the salon
 * filled in both, the Place ID wins: the link is built from it and cannot be
 * mistyped.
 */
export function googleWriteReviewLink(profile: {
  placeId?: string | null;
  writeReviewUrl?: string | null;
} | null): string | null {
  if (!profile) return null;
  if (profile.placeId) {
    return `https://search.google.com/local/writereview?placeid=${encodeURIComponent(profile.placeId)}`;
  }
  // A link saved before the host list was narrowed is not handed out.
  return profile.writeReviewUrl && isGoogleReviewUrl(profile.writeReviewUrl) ? profile.writeReviewUrl : null;
}

/**
 * Only https links to where Google takes reviews: the short links Google
 * gives a business (g.page, maps.app.goo.gl), its "write a review" page,
 * and Google Maps (www.google.<tld>/maps). The link is shown to the salon's
 * clients on a KiraRoom page as "your Google review page", so it must not be
 * able to point anywhere else -- not even another Google service.
 */
export function isGoogleReviewUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  if (host === "g.page" || host === "maps.app.goo.gl") return true;
  if (host === "search.google.com") return path === "/local/writereview" || path.startsWith("/local/writereview/");
  if (/^www\.google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host)) return path === "/maps" || path.startsWith("/maps/");
  return false;
}
