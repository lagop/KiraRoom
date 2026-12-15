import type { CountryPack } from './types';

/**
 * Mexico: written, not open. A salon gets it only when the owner console sets
 * its country to MX; sign-up never picks it (signupOpen: false) until the
 * rest is ready: RFC instead of NIF, invoices without Verifactu (and later
 * CFDI through a PAC), Stripe Connect for Mexican salons, Mexican legal texts
 * and KiraRoom's plans in pesos.
 */
export const MX: CountryPack = {
  code: 'MX',
  name: 'México',
  locale: 'es-MX',
  language: 'es',
  currency: 'MXN',
  defaultTimezone: 'America/Mexico_City',
  // Central time (most of the country), Quintana Roo (no DST) and Baja
  // California (Pacific time).
  timezones: ['America/Mexico_City', 'America/Cancun', 'America/Tijuana'],
  dialCode: '52',
  // Mexican IVA (16 %, 8 % on the northern and southern border strips).
  taxRegimes: ['iva'],
  signupOpen: false,
};
