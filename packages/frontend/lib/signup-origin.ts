/**
 * Where a signup came from. The website (kiraroom.com) adds the channel of
 * its links to /signup (?utm_source=instagram), and a salon's recommendation
 * link its code (?ref=...). They are read from the address and sent with the
 * form; nothing is stored in the browser. The server cleans them
 * (backend growth/signup-origin.ts).
 */
export interface SignupOriginFields {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  referralCode?: string;
}

/** The answers to "¿Cómo nos conociste?"; the texts are signup.heardFrom.options.*. */
export const HEARD_FROM_OPTIONS = [
  "instagram",
  "facebook",
  "tiktok",
  "youtube",
  "google",
  "recomendacion",
  "visita",
  "gestoria",
  "otro",
] as const;

export function signupOriginFromSearch(search: string | null | undefined): SignupOriginFields {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search ?? "");
  } catch {
    return {};
  }
  const read = (name: string) => params.get(name)?.trim().slice(0, 200) || undefined;
  const out: SignupOriginFields = {
    utmSource: read("utm_source"),
    utmMedium: read("utm_medium"),
    utmCampaign: read("utm_campaign"),
    referralCode: read("ref"),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as SignupOriginFields;
}
