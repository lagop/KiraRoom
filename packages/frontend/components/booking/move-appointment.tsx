"use client";

import { useEffect, useState } from "react";
import { publicPageText as t } from "@/lib/translate";
import { formatBookingDate } from "@/lib/public-booking";
import { type MoveSlot, isDayBetween, splitMoveSlots } from "@/lib/move-appointment";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

/**
 * "Cambiar de día": the day and time the client moves her booking to, from
 * the times the salon offers online (GET /public/appointments/:token/move-slots).
 * Times with her professional first; those with somebody else apart, said so.
 */
export function MoveAppointment({
  token,
  info,
  dateLocale,
  onMoved,
  onBack,
}: {
  token: string;
  info: {
    date: string;
    professionalName: string | null;
    minCancelHours: number;
    move?: { firstDay: string | null; lastDay: string | null } | null;
    payment: { state: string };
  };
  dateLocale: string;
  /** The appointment as the server left it. */
  onMoved: (after: unknown) => void;
  onBack: () => void;
}) {
  const first = info.move?.firstDay ?? "";
  const last = info.move?.lastDay ?? "";
  const [day, setDay] = useState(isDayBetween(info.date, first, last) ? info.date : first);
  const [slots, setSlots] = useState<MoveSlot[] | null>(null);
  const [picked, setPicked] = useState<MoveSlot | null>(null);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Asked again after a time was taken meanwhile.
  const [asked, setAsked] = useState(0);
  const inRange = isDayBetween(day, first, last);

  useEffect(() => {
    setPicked(null);
    setSlots(null);
    setFailed(false);
    if (!inRange) return;
    let stale = false;
    fetch(`${API}/public/appointments/${encodeURIComponent(token)}/move-slots?date=${day}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("failed"))))
      .then((data: { slots?: MoveSlot[] }) => {
        if (!stale) setSlots(data.slots ?? []);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [token, day, inRange, asked]);

  async function confirm() {
    if (!picked) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`${API}/public/appointments/${encodeURIComponent(token)}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: day, time: picked.time, ...(picked.other ? { otherProfessional: true } : {}) }),
      });
      if (!res.ok) {
        setError(res.status === 409 ? t("publicPages.appointment.moveTaken") : t("publicPages.appointment.moveFailed"));
        if (res.status === 409) setAsked((n) => n + 1);
        return;
      }
      onMoved(await res.json());
    } catch {
      setError(t("publicPages.appointment.moveFailed"));
    } finally {
      setSending(false);
    }
  }

  const { same, other } = splitMoveSlots(slots ?? []);
  const times = (list: MoveSlot[]) => (
    <div className="grid grid-cols-4 gap-2">
      {list.map((slot) => {
        const on = picked?.time === slot.time;
        return (
          <button
            key={slot.time}
            type="button"
            aria-pressed={on}
            onClick={() => setPicked(slot)}
            disabled={sending}
            data-test="move-time"
            className={`rounded-lg border px-2 py-2.5 text-sm font-medium ${
              on ? "border-purple-600 bg-purple-600 text-white" : "border-gray-300 text-gray-900 hover:bg-gray-50"
            }`}
          >
            {slot.time}
          </button>
        );
      })}
    </div>
  );

  return (
    <div data-test="move-form" className="space-y-4 text-left">
      <div className="space-y-1">
        <label htmlFor="move-day" className="block text-sm font-medium text-gray-900">
          {t("publicPages.appointment.moveDay")}
        </label>
        <input
          id="move-day"
          type="date"
          value={day}
          min={first || undefined}
          max={last || undefined}
          onChange={(e) => {
            setError(null);
            setDay(e.target.value);
          }}
          disabled={sending}
          className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-gray-900"
        />
        {inRange && <p className="text-sm text-gray-500">{formatBookingDate(day, dateLocale)}</p>}
      </div>

      <div aria-live="polite" className="space-y-3">
        {!inRange ? (
          <p className="text-sm text-gray-600">
            {last && day > last
              ? t("publicPages.appointment.moveUntil", { date: formatBookingDate(last, dateLocale) })
              : t("publicPages.appointment.movePickDay")}
          </p>
        ) : failed ? (
          <p className="text-sm text-red-600">{t("publicPages.appointment.moveSlotsFailed")}</p>
        ) : slots === null ? (
          <p className="text-sm text-gray-500">{t("publicPages.common.loading")}</p>
        ) : slots.length === 0 ? (
          <p className="text-sm text-gray-600">{t("publicPages.appointment.moveNoTimes")}</p>
        ) : (
          <>
            {same.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium text-gray-900">
                  {info.professionalName
                    ? t("publicPages.appointment.moveWith", { professional: info.professionalName })
                    : t("publicPages.appointment.moveTimes")}
                </p>
                {times(same)}
              </div>
            )}
            {other.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium text-gray-900">{t("publicPages.appointment.moveWithOther")}</p>
                {times(other)}
              </div>
            )}
          </>
        )}
        {picked && !picked.cancellable && (
          <p data-test="move-late-note" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            {info.payment.state === "paid"
              ? t("publicPages.appointment.moveLatePaid")
              : t("publicPages.appointment.moveLate")}
          </p>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <p className="text-sm text-gray-600">{t("publicPages.appointment.moveOnce")}</p>
      <button
        type="button"
        onClick={confirm}
        disabled={!picked || sending}
        data-test="move-confirm"
        className="w-full rounded-lg bg-purple-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-purple-700 disabled:opacity-60"
      >
        {sending
          ? t("publicPages.common.oneMoment")
          : picked
            ? t("publicPages.appointment.moveTo", { date: formatBookingDate(day, dateLocale), time: picked.time })
            : t("publicPages.appointment.movePickTime")}
      </button>
      <button
        type="button"
        onClick={onBack}
        disabled={sending}
        className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-900 hover:bg-gray-50 disabled:opacity-60"
      >
        {t("publicPages.appointment.moveBack")}
      </button>
    </div>
  );
}
