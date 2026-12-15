import type { TaxRegime } from '../types/tax-regime';

/**
 * Everything that changes from one country to the next, in one place.
 *
 * The product was written for Spain, and Spain was written into it: `"EUR"`,
 * `"es-ES"`, `"Europe/Madrid"` and `"+34"` as literals in hundreds of files.
 * Opening a second country that way means finding every one of them, and
 * every feature written afterwards adds more.
 *
 * A pack is the answer to "what does this country do?". Code never asks
 * "is this Mexico?": it reads the pack of the salon's country and does what
 * it says. A new country is a new pack, not a new branch in every file.
 *
 * Only what the code reads today is here. A field is added when something
 * needs it, with the country that needs it.
 */
export interface CountryPack {
  /** ISO 3166-1 alpha-2, upper case. Stored as-is on `Tenant.country`. */
  code: string;
  /** What a salon owner calls it, in Spanish. */
  name: string;
  /** BCP 47 tag used for numbers, money and dates. */
  locale: string;
  /** Catalogue the texts come from. */
  language: 'es' | 'en';
  /** ISO 4217. What the salon charges its clients in. */
  currency: string;
  /** IANA zone a new salon gets when its own is not known. */
  defaultTimezone: string;
  /** IANA zones inside the country, most common first. */
  timezones: readonly string[];
  /** Country calling code, digits only. */
  dialCode: string;
  /** Indirect tax regimes that exist in the country, the usual one first. */
  taxRegimes: readonly TaxRegime[];
  /**
   * Whether sign-up may put a new salon in this country (from the browser's
   * time zone). A pack can be written before the country is open: until then
   * only the owner console sets a salon to it.
   */
  signupOpen: boolean;
}
