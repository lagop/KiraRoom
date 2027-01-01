"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarClock } from "lucide-react";
import apiClient from "@/lib/api";
import { useTranslations } from "@/lib/use-translation";
import { useToast } from "@/components/ui/use-toast";
import {
  ONLINE_BOOKINGS_MAX,
  ONLINE_BOOKINGS_MIN,
  onlineBookingsLevel,
  parseOnlineBookingsLimit,
  type SalonOnlineBookings,
} from "@/lib/salon-online-bookings";

const TONE = {
  ok: "border-gray-200 bg-white text-gray-700",
  high: "border-amber-200 bg-amber-50 text-amber-900",
  reached: "border-red-200 bg-red-50 text-red-900",
};

const BUTTON =
  "inline-flex items-center justify-center rounded-lg border border-gray-200 bg-white px-4 py-2 text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50";

/**
 * On a salon's console page: its online bookings of the last 24 hours and
 * how many it may take, which can be set here when the automatic limit cuts
 * a salon that is simply busy. The server audit-logs each change.
 */
export function OnlineBookingsCard({ tenantId }: { tenantId: string }) {
  const t = useTranslations();
  const { toast } = useToast();
  const [day, setDay] = useState<SalonOnlineBookings | null>(null);
  const [failed, setFailed] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    apiClient
      .getSaasTenantOnlineBookings(tenantId)
      .then(setDay)
      .catch(() => setFailed(true));
  }, [tenantId]);

  useEffect(load, [load]);

  const save = async (perDay: number | null) => {
    setSaving(true);
    try {
      const next = await apiClient.setSaasTenantOnlineBookings(tenantId, perDay);
      setDay(next);
      setTyped(null);
      toast({ title: t("saas.online_bookings.saved", { limit: next.limit }) });
    } catch (err) {
      console.error("Error changing the online bookings limit:", err);
      toast({ title: t("saas.online_bookings.failed"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const perDay = parseOnlineBookingsLimit(typed ?? "");
    setInvalid(perDay === null);
    if (perDay !== null) void save(perDay);
  };

  const level = day ? onlineBookingsLevel(day) : "ok";

  return (
    <div className={`rounded-xl border p-4 text-sm ${TONE[level]}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <CalendarClock className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">{t("saas.online_bookings.title")}</p>
            {failed && <p>{t("saas.online_bookings.load_failed")}</p>}
            {day && (
              <>
                <p>
                  {t("saas.online_bookings.used", { made: day.made, limit: day.limit })}
                  {level !== "ok" && ` ${t(`saas.online_bookings.${level}`)}`}
                </p>
                {day.made > 0 && (
                  <p className="mt-0.5">
                    {t("saas.online_bookings.detail", {
                      people: day.people,
                      newPeople: day.newPeople,
                      cancelled: day.cancelled,
                      lastHour: day.lastHour,
                    })}
                  </p>
                )}
                <p className="mt-0.5 text-xs opacity-75">
                  {day.override !== null
                    ? t("saas.online_bookings.manual", { automatic: day.automatic })
                    : t("saas.online_bookings.automatic", { professionals: day.professionals })}
                </p>
              </>
            )}
          </div>
        </div>
        {failed && (
          <button type="button" onClick={load} className={BUTTON}>
            {t("saas.online_bookings.retry")}
          </button>
        )}
        {day && typed === null && (
          <button
            type="button"
            onClick={() => {
              setInvalid(false);
              setTyped(String(day.limit));
            }}
            className={BUTTON}
          >
            {t("saas.online_bookings.change")}
          </button>
        )}
      </div>
      {day && typed !== null && (
        <form onSubmit={submit} noValidate className="mt-4 border-t border-gray-200 pt-4">
          <label htmlFor="online-bookings-limit" className="block font-medium">
            {t("saas.online_bookings.input")}
          </label>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <input
              id="online-bookings-limit"
              type="number"
              inputMode="numeric"
              min={ONLINE_BOOKINGS_MIN}
              max={ONLINE_BOOKINGS_MAX}
              autoFocus
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              aria-invalid={invalid}
              aria-describedby="online-bookings-limit-hint"
              className="w-28 rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900"
            />
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center rounded-lg bg-slate-800 px-4 py-2 text-white transition-colors hover:bg-slate-700 disabled:opacity-50"
            >
              {t("saas.online_bookings.save")}
            </button>
            {day.override !== null && (
              <button type="button" disabled={saving} onClick={() => void save(null)} className={BUTTON}>
                {t("saas.online_bookings.back_to_automatic")}
              </button>
            )}
            <button type="button" disabled={saving} onClick={() => setTyped(null)} className={BUTTON}>
              {t("common.cancel")}
            </button>
          </div>
          <p id="online-bookings-limit-hint" className={`mt-1 text-xs ${invalid ? "text-red-700" : "opacity-75"}`}>
            {t(invalid ? "saas.online_bookings.invalid" : "saas.online_bookings.hint")}
          </p>
        </form>
      )}
    </div>
  );
}
