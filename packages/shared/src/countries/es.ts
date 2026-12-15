import type { CountryPack } from './types';

export const ES: CountryPack = {
  code: 'ES',
  name: 'España',
  locale: 'es-ES',
  language: 'es',
  currency: 'EUR',
  defaultTimezone: 'Europe/Madrid',
  // Ceuta and Melilla really are Africa/Ceuta, even though it holds the same
  // offset as Madrid today.
  timezones: ['Europe/Madrid', 'Atlantic/Canary', 'Africa/Ceuta'],
  dialCode: '34',
  taxRegimes: ['iva', 'igic', 'ipsi'],
  signupOpen: true,
};
