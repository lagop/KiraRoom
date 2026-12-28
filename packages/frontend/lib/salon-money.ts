"use client";

import { useEffect, useMemo, useState } from "react";
import apiClient, { getToken } from "./api";
import { moneyFormatOf, type MoneyFormat } from "./money-format";
import { dateLocaleOf } from "./date-format";
import { FALLBACK_SALON_TIMEZONE } from "../components/Calendar/salon-time";

/**
 * How the signed-in salon writes money ({ currency, locale }), from GET
 * /auth/tenant (its country and currency). One request per session token
 * and page load, shared by every screen that asks; until it answers, and
 * with no session, the default country's (Spain), which is what the panel
 * always wrote.
 *
 * Not kept in localStorage like the language: a browser shared by two
 * salons would write one's money in the other's currency.
 */
type SalonWays = {
  country?: string | null;
  currency?: string | null;
  language?: string | null;
  timezone?: string | null;
};

let cached: { token: string; promise: Promise<SalonWays> } | null = null;

function salonOf(token: string) {
  if (!cached || cached.token !== token) {
    const promise = apiClient.getTenant().then(
      (t) => ({ country: t.country, currency: t.currency, language: t.language, timezone: t.timezone }),
      () => ({}),
    );
    cached = { token, promise };
  }
  return cached.promise;
}

/** The signed-in salon (country, currency, language), {} until it answers. */
function useSalonWays(): SalonWays {
  const [salon, setSalon] = useState<SalonWays>({});
  useEffect(() => {
    const token = getToken();
    if (!token) return;
    let alive = true;
    salonOf(token).then((s) => {
      if (alive) setSalon(s);
    });
    return () => {
      alive = false;
    };
  }, []);
  return salon;
}

export function useSalonMoney(): Required<MoneyFormat> {
  const salon = useSalonWays();
  // The same object while the salon is the same, so effects and memos that
  // depend on it run once.
  return useMemo(() => moneyFormatOf(salon), [salon.country, salon.currency]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * The signed-in salon's time zone, for the hours of what is recorded as an
 * instant (a payment, a message): read on the computer's own clock they were
 * another hour for whoever looks from elsewhere.
 */
export function useSalonZone(): string {
  return useSalonWays().timezone || FALLBACK_SALON_TIMEZONE;
}

/**
 * The locale the signed-in salon writes dates and plain numbers in
 * (lib/date-format.ts): es-ES for a Spanish salon, as the panel always wrote.
 */
export function useSalonDateLocale(): string {
  const salon = useSalonWays();
  return useMemo(() => dateLocaleOf(salon), [salon.country, salon.language]); // eslint-disable-line react-hooks/exhaustive-deps
}
