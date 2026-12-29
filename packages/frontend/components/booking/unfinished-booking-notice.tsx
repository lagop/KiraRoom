"use client";

import { useEffect, useRef, useState } from "react";
import { clockAt } from "@/lib/booking-calendar";
import { formatBookingDate } from "@/lib/public-booking";
import type { Translate } from "@/lib/translate";
import { bookingTokenOf, forgetUnfinished, unfinishedBooking, type UnfinishedBooking } from "@/lib/unfinished-booking";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

/**
 * "Tienes una reserva sin terminar": back at the salon's page (or its
 * widget) after leaving the payment page. It leads to the booking's own
 * page, where she pays or lets it go. Asked of the server first: she may
 * have paid since, or let it go, and then there is nothing to finish.
 */
export function UnfinishedBookingNotice({
  slug,
  t,
  dateLocale,
  onReturn,
  timeZone,
}: {
  slug: string;
  t: Translate;
  dateLocale: string;
  /** "Back" brought the page as she left it, without loading it again. */
  onReturn?: () => void;
  /** The salon's. */
  timeZone?: string | null;
}) {
  const [booking, setBooking] = useState<UnfinishedBooking | null>(null);
  const returned = useRef(onReturn);
  returned.current = onReturn;

  useEffect(() => {
    let store: Storage;
    try {
      store = window.localStorage;
    } catch {
      return;
    }
    let gone = false;
    const look = async () => {
      const saved = unfinishedBooking(store, slug);
      if (!saved) return setBooking(null);
      try {
        const res = await fetch(`${API}/public/appointments/${encodeURIComponent(bookingTokenOf(saved))}`);
        if (!res.ok && res.status !== 404) return;
        const now = res.ok ? ((await res.json()) as { state?: string; payment?: { holdUntil?: string | null } }) : null;
        const waiting = now?.state === "awaiting_payment";
        if (!waiting) forgetUnfinished(store, slug);
        if (!gone) setBooking(waiting ? { ...saved, holdUntil: now?.payment?.holdUntil ?? saved.holdUntil } : null);
      } catch {
        // No answer: nothing is said rather than something that may not be so.
      }
    };
    void look();
    const back = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      returned.current?.();
      void look();
    };
    window.addEventListener("pageshow", back);
    return () => {
      gone = true;
      window.removeEventListener("pageshow", back);
    };
  }, [slug]);

  if (!booking) return null;
  // On the salon's clock, like the booking's time next to it.
  const until = clockAt(booking.holdUntil, dateLocale, timeZone) ?? "";
  return (
    <div role="status" data-test="unfinished-booking" className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
      <p className="font-semibold">{t("publicPages.unfinishedBooking.title")}</p>
      <p className="mt-1 text-sm">
        {t("publicPages.unfinishedBooking.body", {
          service: booking.serviceName,
          date: formatBookingDate(booking.date, dateLocale),
          time: booking.time,
          until,
        })}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        {/* The whole window: the widget sits in an iframe on the salon's site. */}
        <a
          href={booking.manageUrl}
          target="_top"
          className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700"
        >
          {t("publicPages.unfinishedBooking.continue")}
        </a>
        <button
          type="button"
          onClick={() => {
            forgetUnfinished(window.localStorage, slug);
            setBooking(null);
          }}
          className="text-sm underline"
        >
          {t("publicPages.unfinishedBooking.hide")}
        </button>
      </div>
    </div>
  );
}
