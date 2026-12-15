"use client";

import { useEffect, useMemo, useState } from "react";
import apiClient, { getToken } from "./api";
import { moneyFormatOf, type MoneyFormat } from "./money-format";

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
let cached: { token: string; promise: Promise<{ country?: string | null; currency?: string | null }> } | null = null;

function salonOf(token: string) {
  if (!cached || cached.token !== token) {
    const promise = apiClient.getTenant().then(
      (t) => ({ country: t.country, currency: t.currency }),
      () => ({}),
    );
    cached = { token, promise };
  }
  return cached.promise;
}

export function useSalonMoney(): Required<MoneyFormat> {
  const [salon, setSalon] = useState<{ country?: string | null; currency?: string | null }>({});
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
  // The same object while the salon is the same, so effects and memos that
  // depend on it run once.
  return useMemo(() => moneyFormatOf(salon), [salon.country, salon.currency]); // eslint-disable-line react-hooks/exhaustive-deps
}
