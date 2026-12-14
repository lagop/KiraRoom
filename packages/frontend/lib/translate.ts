// The catalogue lookup, with nothing of the browser in it: server components
// (a salon's not-found page, page metadata) and the "use client" hooks of
// use-translation.ts both read their texts through here.
import esTranslations from "../messages/es.json";
import enTranslations from "../messages/en.json";

type Translations = Record<string, any>;

const translations: Record<string, Translations> = {
  es: esTranslations,
  en: enTranslations,
};

export type TextParams = Record<string, any>;

/**
 * A translator: what useTranslations() and translatorFor() give. The lib
 * helpers that write sentences take one, Spanish when not given.
 */
export type Translate = (key: string, params?: TextParams) => string;

/** `{name}` in a sentence → its value; a name with no value stays as written. */
export function fillParams(text: string, params: TextParams): string {
  return text.replace(/\{(\w+)\}/g, (_, param) => String(params[param] ?? `{${param}}`));
}

export function getTranslation(language: string, key: string, params?: TextParams): string {
  const keys = key.split(".");
  let value: any = translations[language] ?? translations.es;

  for (const k of keys) {
    value = value?.[k];
    if (value === undefined) break;
  }

  if (typeof value !== "string") {
    return key; // Return key if translation not found
  }

  return params ? fillParams(value, params) : value;
}

/**
 * A translator in a fixed language, for pages that speak the salon's
 * language whoever visits (its public page, widget, error page): never the
 * visitor's panel language from localStorage. Anything but "en" is Spanish.
 */
export function salonLanguage(language: string | null | undefined): "es" | "en" {
  return language === "en" ? "en" : "es";
}

export function translatorFor(language: string | null | undefined) {
  const lang = salonLanguage(language);
  return (key: string, params?: TextParams) => getTranslation(lang, key, params);
}

/**
 * The pages a link in an email or SMS opens (cancel an appointment, leave the
 * wait list, unsubscribe, rate a visit) and the booking widget. They are
 * written in Spanish today whatever the salon's language: their server
 * answers do not say it yet. When they do, pass it to translatorFor.
 */
export const publicPageText = translatorFor("es");
