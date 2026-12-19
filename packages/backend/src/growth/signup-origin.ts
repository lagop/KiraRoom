import { Transform } from "class-transformer";

/**
 * Where a signup came from. The links KiraRoom publishes carry the channel
 * (kiraroom.com/?utm_source=instagram); the website passes it from page to
 * page and adds it to its signup button, without storing anything in the
 * browser. Besides, the signup form asks "¿Cómo nos conociste?", for who saw
 * a reel and came back later typing the address.
 *
 * Both are kept as given after cleaning: they are a figure for the console,
 * never a reason to refuse a signup.
 */

/** The channel of a signup made with another salon's link. */
export const REFERRAL_SOURCE = "recomendacion";

/** The answers of the form; the texts are the frontend's (signup.heardFrom). */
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
export type HeardFrom = (typeof HEARD_FROM_OPTIONS)[number];

/** DTO decorator: a text, cut to 200 characters; anything else is left out instead of refusing the form. */
export function DroppedUnlessText(): PropertyDecorator {
  return Transform(({ value }) => (typeof value === "string" ? value.slice(0, 200) : undefined));
}

/** A label safe to store and group by: "Instagram DM" → "instagram-dm". Null when nothing is left. */
export function cleanTag(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const tag = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "-")
    .slice(0, max)
    .replace(/^-+|-+$/g, "");
  return tag || null;
}

export interface SignupOrigin {
  signupSource: string | null;
  signupMedium: string | null;
  signupCampaign: string | null;
  heardFrom: HeardFrom | null;
}

export function signupOrigin(
  input: { source?: unknown; medium?: unknown; campaign?: unknown; heardFrom?: unknown },
  opts: { referred?: boolean } = {},
): SignupOrigin {
  const heard = HEARD_FROM_OPTIONS.find((o) => o === input.heardFrom) ?? null;
  return {
    signupSource: opts.referred ? REFERRAL_SOURCE : cleanTag(input.source, 40),
    signupMedium: cleanTag(input.medium, 40),
    signupCampaign: cleanTag(input.campaign, 60),
    heardFrom: heard,
  };
}

/** The channel the console counts a salon under: the link's, else her answer, else "directo". */
export function signupChannel(t: { signupSource?: string | null; heardFrom?: string | null }): string {
  return t.signupSource || t.heardFrom || "directo";
}
