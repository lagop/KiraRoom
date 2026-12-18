"use client";

import { useCallback, useEffect, useState } from "react";
import apiClient, { getToken } from "./api";

import { getTranslation, salonLanguage, translatorFor } from "./translate";

// The lookup itself lives in ./translate (no browser in it, so server
// components can use it too); these stay importable from here.
export { salonLanguage, translatorFor };

/**
 * Which source should supply the UI language, without doing any I/O.
 *
 * Both hooks below used to call the authenticated `GET /auth/tenant`
 * whenever localStorage held no `kira_language`. On a public page -- the
 * login form uses `useTranslations()` -- there is no session, so that call
 * answers 401, and api.ts's 401 handler navigates to /login. From /login
 * that is a reload, and the page refreshed forever.
 *
 * So the language preference of a logged-out visitor is not worth a request
 * that cannot succeed. Asking for a token first is both the fix and the
 * honest description of the dependency.
 *
 * Extracted as a pure function because the bug lived in the branching, not
 * in the fetch.
 */
export type LanguageSource =
  | { kind: "saved"; language: string }
  | { kind: "fetch" }
  | { kind: "default" };

export const SUPPORTED_LANGUAGES = ["es", "en"];
export const DEFAULT_LANGUAGE = "es";

export function resolveLanguageSource(
  saved: string | null,
  hasToken: boolean,
): LanguageSource {
  if (saved && SUPPORTED_LANGUAGES.includes(saved)) {
    return { kind: "saved", language: saved };
  }
  // No session: the tenant endpoint would 401, and a 401 on a public page is
  // what caused the login reload loop.
  if (!hasToken) return { kind: "default" };
  return { kind: "fetch" };
}

export function useTranslations() {
  // Initialize with localStorage value or default to "es"
  // For SSR consistency, always start with "es" and let client update after hydration
  const [language, setLanguage] = useState("es");

  useEffect(() => {
    const loadLanguage = async () => {
      try {
        const source = resolveLanguageSource(
          localStorage.getItem("kira_language"),
          Boolean(getToken()),
        );
        if (source.kind === "saved") {
          setLanguage(source.language);
          return;
        }
        if (source.kind === "default") {
          setLanguage(DEFAULT_LANGUAGE);
          return;
        }

        const tenant = await apiClient.getTenant();
        const tenantLang = tenant.language || DEFAULT_LANGUAGE;
        setLanguage(tenantLang);
        // Save to localStorage for future visits
        localStorage.setItem("kira_language", tenantLang);
      } catch (error) {
        console.warn("Could not load language, using default:", error);
        setLanguage("es");
      }
    };

    loadLanguage();
  }, []);

  // The same function until the language changes: screens list `t` in their
  // effects' dependencies, and a new one on every render made them load
  // again without end (Conversaciones asked the API 13 times a second).
  const t = useCallback(
    (key: string, params?: Record<string, any>) => getTranslation(language, key, params),
    [language],
  );

  return t;
}

// Hook to get tenant language and provide translation function
export function useTenantTranslations() {
  const [tenantLanguage, setTenantLanguage] = useState("es");
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const loadTenantLanguage = async () => {
      try {
        const source = resolveLanguageSource(
          localStorage.getItem("kira_language"),
          Boolean(getToken()),
        );
        if (source.kind === "saved") {
          setTenantLanguage(source.language);
          setIsLoading(false);
          return;
        }
        if (source.kind === "default") {
          setTenantLanguage(DEFAULT_LANGUAGE);
          setIsLoading(false);
          return;
        }

        const tenant = await apiClient.getTenant();
        setTenantLanguage(tenant.language || DEFAULT_LANGUAGE);
      } catch (error) {
        console.warn("Could not load tenant language, using default:", error);
        setTenantLanguage("es");
      } finally {
        setIsLoading(false);
      }
    };

    loadTenantLanguage();
  }, []);

  const translate = useCallback(
    (key: string, params?: Record<string, any>) => getTranslation(tenantLanguage, key, params),
    [tenantLanguage],
  );

  return {
    language: tenantLanguage,
    isLoading,
    t: translate,
    setLanguage: setTenantLanguage,
  };
}
