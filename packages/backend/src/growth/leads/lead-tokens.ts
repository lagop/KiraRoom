import { createHmac, timingSafeEqual } from "crypto";

export type LeadTokenUse = "confirm" | "unsubscribe";
const SIGNATURE_CHARS = 32;

/**
 * The signed links of the kit's emails. The use is part of the signature: a
 * link that unsubscribes cannot confirm. Nothing personal goes in the
 * address, only the row's id.
 */
function sign(secret: string, use: LeadTokenUse, payload: string): string {
  // A key of its own, so a signature here is valid nowhere else.
  const key = createHmac("sha256", secret).update(`marketing-lead:${use}:v1`).digest();
  return createHmac("sha256", key).update(payload).digest("base64url").slice(0, SIGNATURE_CHARS);
}

export function leadToken(secret: string, use: LeadTokenUse, leadId: string): string {
  const payload = Buffer.from(leadId).toString("base64url");
  return `${payload}.${sign(secret, use, payload)}`;
}

/** The lead a link names, or null when it is malformed, for another use or not ours. */
export function parseLeadToken(secret: string, use: LeadTokenUse, token: unknown): string | null {
  if (typeof token !== "string") return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(secret, use, payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return Buffer.from(payload, "base64url").toString() || null;
}
