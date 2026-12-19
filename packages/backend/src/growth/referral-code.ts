import { randomInt } from "crypto";

/** No 0/O, 1/I/L: a code can be read out over the phone. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const REFERRAL_CODE_LENGTH = 8;

export function newReferralCode(): string {
  return Array.from({ length: REFERRAL_CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
}

/** The code as stored, or null when it cannot be one. */
export function normalizeReferralCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return new RegExp(`^[${ALPHABET}]{${REFERRAL_CODE_LENGTH}}$`).test(code) ? code : null;
}

/** A salon whose code can be used now. */
export const REFERRER_WHERE = { deletedAt: null, blockedAt: null } as const;
