import { ES } from './es';
import { MX } from './mx';
import type { CountryPack } from './types';

export type { CountryPack } from './types';

/** Countries a salon can be in. A new one is added here, with its pack. */
export const COUNTRY_PACKS: Readonly<Record<string, CountryPack>> = {
  ES,
  MX,
};

/** The country a salon is in when nothing says otherwise. */
export const DEFAULT_COUNTRY = 'ES';

export const DEFAULT_COUNTRY_PACK: CountryPack = ES;

export const SUPPORTED_COUNTRIES: readonly string[] = Object.keys(COUNTRY_PACKS);

export function isSupportedCountry(value: unknown): value is string {
  return typeof value === 'string' && value.trim().toUpperCase() in COUNTRY_PACKS;
}

/**
 * The pack for a stored country code.
 *
 * Falls back to the default rather than throwing: the owner console could set
 * a tenant to a country that has no pack yet (PT, FR, MX…), and such a salon
 * has always behaved as a Spanish one. Refusing it here would turn a missing
 * pack into a broken screen.
 */
export function countryPackOf(country: unknown): CountryPack {
  if (typeof country !== 'string') return DEFAULT_COUNTRY_PACK;
  return COUNTRY_PACKS[country.trim().toUpperCase()] ?? DEFAULT_COUNTRY_PACK;
}

/**
 * The country an IANA zone is in, or null when no pack has it.
 *
 * A sign-up does not ask for the country: the browser's zone already says it,
 * and asking is one more field. `Europe/Madrid` and `Atlantic/Canary` are
 * Spain; a zone no pack lists says nothing. Only countries open to sign-up
 * answer: a Mexican zone says nothing while Mexico is not open.
 */
export function countryOfTimezone(timezone: unknown): string | null {
  if (typeof timezone !== 'string') return null;
  for (const pack of Object.values(COUNTRY_PACKS)) {
    if (pack.signupOpen && pack.timezones.includes(timezone)) return pack.code;
  }
  return null;
}
