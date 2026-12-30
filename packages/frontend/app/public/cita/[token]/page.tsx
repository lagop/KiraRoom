"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { AlertCircle, CalendarClock, CalendarX, Check, CreditCard, Loader2, Phone } from "lucide-react";
import { formatBookingDate } from "@/lib/public-booking";
import { euros, paymentReturn, safeCheckoutUrl } from "@/lib/booking-payment";
import { publicPageText as t } from "@/lib/translate";
import { dateLocaleOf } from "@/lib/date-format";
import { moneyFormatOf } from "@/lib/money-format";
import { type BookingCalendar, clockAt, safeCalendar } from "@/lib/booking-calendar";
import { CalendarLinks } from "@/components/booking/calendar-links";
import { MoveAppointment } from "@/components/booking/move-appointment";

const API =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

/** GET/POST /public/appointments/:token (backend public-appointment.controller.ts). */
interface CancelLinkInfo {
  state: "cancellable" | "too_late" | "cancelled" | "closed" | "awaiting_payment";
  canCancel: boolean;
  status?: string;
  salonName: string;
  salonPhone: string | null;
  /** Which of the salon's locations, when it has several. */
  place?: { name: string; address: string | null } | null;
  /** The salon's time zone: the hours are said in it. */
  timezone?: string | null;
  serviceName: string | null;
  professionalName: string | null;
  date: string;
  time: string;
  minCancelHours: number;
  bookingUrl?: string | null;
  acceptsBookings?: boolean;
  /** Just booked, inside minCancelHours: until when it can be undone. */
  graceUntil?: string | null;
  calendar?: BookingCalendar | null;
  /** "Cambiar de día": open, already used, only the salon can (call), or nothing to move (off). Absent from older servers. */
  move?: { state: "open" | "used" | "call" | "off"; firstDay: string | null; lastDay: string | null } | null;
  /** Online payment at booking: held while she pays, paid, or none. */
  payment: {
    state: "none" | "awaiting" | "paid";
    kind: "deposit" | "full" | null;
    amountCents: number | null;
    holdUntil: string | null;
  };
  /** The salon's country, language and currency; absent from older servers. */
  country?: string | null;
  language?: string | null;
  currency?: string | null;
}

/** How long (ms) and how often the page asks again after she paid, until Stripe's notice arrives. */
const POLL_EVERY_MS = 3000;
const POLL_TIMES = 20;


/**
 * "Cancelar mi cita": the page the link in the confirmation email or SMS of
 * an online booking opens. The client cancels without an account, outside
 * the salon's minimum notice or in the first minutes after booking; later
 * she is asked to call the salon.
 * With that same notice she may move it once to another day or time
 * (MoveAppointment), keeping the service and what she paid.
 *
 * Opening it cancels nothing: mail scanners and link previews follow links,
 * so only the button does (POST).
 */
export default function CancelAppointmentPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token as string;
  const [info, setInfo] = useState<CancelLinkInfo | null>(null);
  const [error, setError] = useState<"invalid" | "gone" | "generic" | null>(null);
  const [sending, setSending] = useState(false);
  const [justCancelled, setJustCancelled] = useState(false);
  // Back from Stripe: "ok" (she paid, the notice may still be on its way) or "cancelado".
  const [back, setBack] = useState<"ok" | "cancelado" | null>(null);
  const [polls, setPolls] = useState(0);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  // She let go of a booking that was only held: nothing was charged, nobody was told.
  const [releasedHold, setReleasedHold] = useState(false);
  // Its booking was let go unpaid; where to book again, when the link says the salon.
  const [goneUrl, setGoneUrl] = useState<string | null>(null);
  // Just paid: a first press on "Cancelar mi cita" asks before cancelling.
  const [asking, setAsking] = useState(false);
  const [moving, setMoving] = useState(false);
  // Moved just now, from here.
  const [moved, setMoved] = useState(false);

  useEffect(() => {
    setBack(paymentReturn(window.location.search));
  }, []);

  useEffect(() => {
    const salon = new URLSearchParams(window.location.search).get("salon");
    fetch(`${API}/public/appointments/${encodeURIComponent(token)}${salon ? `?salon=${encodeURIComponent(salon)}` : ""}`)
      .then(async (r) => {
        if (r.status === 404) throw new Error("invalid");
        if (r.status === 410) {
          const body = (await r.json().catch(() => null)) as { bookingUrl?: string | null } | null;
          setGoneUrl(body?.bookingUrl ?? null);
          throw new Error("gone");
        }
        if (!r.ok) throw new Error("generic");
        return r.json();
      })
      .then((data: CancelLinkInfo) => setInfo(data))
      .catch((err) => setError(err.message === "invalid" || err.message === "gone" ? err.message : "generic"));
  }, [token]);

  // She paid and came back: the confirmation is Stripe's notice to the server,
  // which can be a few seconds behind her. Ask again until the booking is real.
  useEffect(() => {
    if (back !== "ok" || info?.state !== "awaiting_payment" || polls >= POLL_TIMES) return;
    const timer = window.setTimeout(async () => {
      try {
        const r = await fetch(`${API}/public/appointments/${encodeURIComponent(token)}`);
        if (r.ok) setInfo((await r.json()) as CancelLinkInfo);
      } finally {
        setPolls((n) => n + 1);
      }
    }, POLL_EVERY_MS);
    return () => window.clearTimeout(timer);
  }, [back, info?.state, polls, token]);

  async function payNow() {
    setPaying(true);
    setPayError(null);
    try {
      const res = await fetch(`${API}/public/appointments/${encodeURIComponent(token)}/pay`, { method: "POST" });
      if (res.status === 410) {
        setPayError(t("publicPages.appointment.payExpired"));
        setPaying(false);
        return;
      }
      if (!res.ok) throw new Error("generic");
      const url = safeCheckoutUrl(((await res.json()) as { checkoutUrl?: string }).checkoutUrl);
      if (!url) throw new Error("generic");
      window.location.assign(url);
    } catch {
      setPayError(t("publicPages.appointment.payOpenFailed"));
      setPaying(false);
    }
  }

  async function cancel() {
    setSending(true);
    try {
      const res = await fetch(`${API}/public/appointments/${encodeURIComponent(token)}/cancel`, { method: "POST" });
      if (!res.ok) throw new Error(res.status === 404 ? "invalid" : "generic");
      const data = (await res.json()) as CancelLinkInfo;
      if (info?.state === "awaiting_payment" && data.state === "cancelled") setReleasedHold(true);
      setInfo(data);
      if (data.state === "cancelled") setJustCancelled(true);
    } catch (err) {
      setError((err as Error).message === "invalid" ? "invalid" : "generic");
    } finally {
      setSending(false);
    }
  }

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen flex items-center justify-center p-6 bg-gray-50">
      <div className="bg-white rounded-xl p-8 shadow max-w-md w-full text-center space-y-4">
        {children}
      </div>
    </div>
  );

  if (error) {
    return shell(
      <>
        <AlertCircle className="w-10 h-10 text-red-500 mx-auto" aria-hidden="true" />
        <h1 className="font-semibold">
          {error === "gone"
            ? t("publicPages.appointment.holdGoneTitle")
            : error === "invalid"
              ? t("publicPages.common.invalidLink")
              : t("publicPages.common.somethingFailed")}
        </h1>
        <p className="text-sm text-gray-500">
          {error === "gone"
            ? t("publicPages.appointment.holdGoneBody")
            : error === "invalid"
              ? t("publicPages.appointment.invalidHelp")
              : t("publicPages.common.tryAgainSoon")}
        </p>
        {error === "gone" && goneUrl && /^https?:\/\//.test(goneUrl) && (
          <a
            href={goneUrl}
            data-test="book-again"
            className="inline-block rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-900 hover:bg-gray-50"
          >
            {t("publicPages.appointment.bookAgain")}
          </a>
        )}
      </>,
    );
  }

  if (!info) {
    return shell(<p className="text-sm text-gray-500">{t("publicPages.common.loading")}</p>);
  }

  // Dates and money the salon's way (its country and currency). The page's
  // sentences are in Spanish, so its dates are too: the language is not passed.
  const dateLocale = dateLocaleOf({ country: info.country });
  const money = moneyFormatOf({ country: info.country, currency: info.currency });
  const when = t("publicPages.appointment.when", { date: formatBookingDate(info.date, dateLocale), time: info.time });
  const amount = info.payment.amountCents ? euros(info.payment.amountCents, money) : "";
  const what =
    info.payment.kind === "full" ? t("publicPages.appointment.whatFull") : t("publicPages.appointment.whatDeposit");
  // Sentences that follow one another in a paragraph, those that apply.
  const sentences = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");
  const paid = info.payment.state === "paid";
  const graceUntil = clockAt(info.graceUntil, dateLocale, info.timezone);
  const details = (
    <dl
      data-test="cancel-details"
      className="mx-auto grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 rounded-lg bg-gray-50 p-4 text-left text-sm"
    >
      <dt className="text-gray-500">{t("publicPages.appointment.labelSalon")}</dt>
      <dd className="font-medium text-gray-900">{info.salonName}</dd>
      {info.serviceName && (
        <>
          <dt className="text-gray-500">{t("publicPages.appointment.labelService")}</dt>
          <dd className="font-medium text-gray-900">{info.serviceName}</dd>
        </>
      )}
      {info.professionalName && (
        <>
          <dt className="text-gray-500">{t("publicPages.appointment.labelWith")}</dt>
          <dd className="font-medium text-gray-900">{info.professionalName}</dd>
        </>
      )}
      <dt className="text-gray-500">{t("publicPages.appointment.labelWhen")}</dt>
      <dd className="font-medium text-gray-900">{when}</dd>
      {info.place && (
        <>
          <dt className="text-gray-500">{t("bookingPublic.summary_location")}</dt>
          <dd data-test="cancel-place" className="font-medium text-gray-900">
            {info.place.name}
            {info.place.address ? ` · ${info.place.address}` : ""}
          </dd>
        </>
      )}
      {info.payment.state === "paid" && amount && (
        <>
          <dt className="text-gray-500">{t("publicPages.appointment.labelPaid")}</dt>
          <dd className="font-medium text-gray-900">{amount}</dd>
        </>
      )}
    </dl>
  );
  const callSalon = info.salonPhone ? (
    <a
      href={`tel:${info.salonPhone.replace(/\s+/g, "")}`}
      className="inline-flex items-center justify-center gap-2 w-full rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-900 hover:bg-gray-50"
    >
      <Phone className="w-4 h-4" aria-hidden="true" />
      {info.salonPhone}
    </a>
  ) : null;

  if (info.state === "awaiting_payment") {
    // Back from the payment page and waiting for Stripe's notice to reach us.
    if (back === "ok") {
      const gaveUp = polls >= POLL_TIMES;
      return shell(
        <div role="status" aria-live="polite" data-test="payment-confirming" className="space-y-4">
          {gaveUp ? (
            <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" aria-hidden="true" />
          ) : (
            <Loader2 className="w-10 h-10 text-purple-600 mx-auto animate-spin" aria-hidden="true" />
          )}
          <h1 className="text-xl font-semibold">
            {gaveUp ? t("publicPages.appointment.notSeenTitle") : t("publicPages.appointment.confirmingTitle")}
          </h1>
          {details}
          <p className="text-sm text-gray-600">
            {gaveUp ? t("publicPages.appointment.notSeenBody") : t("publicPages.appointment.confirmingBody")}
          </p>
          {gaveUp && callSalon}
        </div>,
      );
    }
    const until = clockAt(info.payment.holdUntil, dateLocale, info.timezone);
    return shell(
      <div data-test="payment-pending" className="space-y-4">
        <CreditCard className="w-10 h-10 text-purple-600 mx-auto" aria-hidden="true" />
        <h1 className="text-xl font-semibold">
          {back === "cancelado"
            ? t("publicPages.appointment.notCompletedTitle")
            : t("publicPages.appointment.pendingTitle")}
        </h1>
        {details}
        <p className="text-sm text-gray-600">
          {sentences(
            amount
              ? t("publicPages.appointment.pendingBodyAmount", { what, amount })
              : t("publicPages.appointment.pendingBody", { what }),
            until && t("publicPages.appointment.heldUntil", { time: until }),
          )}
        </p>
        {payError && (
          <p role="alert" className="text-sm text-red-600">
            {payError}
          </p>
        )}
        <button
          type="button"
          onClick={payNow}
          disabled={paying || sending}
          data-test="payment-pay"
          className="w-full rounded-lg bg-purple-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-purple-700 disabled:opacity-60"
        >
          {paying
            ? t("publicPages.appointment.openingPayment")
            : amount
              ? t("publicPages.appointment.payAmount", { amount })
              : t("publicPages.appointment.pay")}
        </button>
        <button
          type="button"
          onClick={cancel}
          disabled={paying || sending}
          data-test="payment-release"
          className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-900 hover:bg-gray-50 disabled:opacity-60"
        >
          {sending ? t("publicPages.common.oneMoment") : t("publicPages.appointment.release")}
        </button>
      </div>,
    );
  }

  if (info.state === "cancelled") {
    return shell(
      <div role="status" aria-live="polite" data-test="cancel-done" className="space-y-4">
        <Check className="w-12 h-12 text-green-600 mx-auto" aria-hidden="true" />
        <h1 className="text-xl font-semibold">
          {releasedHold
            ? t("publicPages.appointment.releasedTitle")
            : justCancelled
              ? t("publicPages.appointment.justCancelledTitle")
              : t("publicPages.appointment.alreadyCancelledTitle")}
        </h1>
        {details}
        <p className="text-sm text-gray-600">
          {releasedHold
            ? t("publicPages.appointment.releasedBody")
            : justCancelled
              ? sentences(
                  t("publicPages.appointment.salonTold", { salon: info.salonName }),
                  amount && t("publicPages.appointment.refundToCard", { amount }),
                  info.acceptsBookings === false
                    ? t("publicPages.appointment.bookAnotherCall")
                    : t("publicPages.appointment.bookAnother"),
                )
              : t("publicPages.appointment.nothingElse")}
        </p>
        {info.bookingUrl && /^https?:\/\//.test(info.bookingUrl) && (
          <a
            href={info.bookingUrl}
            data-test="book-again"
            className="inline-block rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-900 hover:bg-gray-50"
          >
            {t("publicPages.appointment.bookAgain")}
          </a>
        )}
      </div>,
    );
  }

  // Just back from paying for a visit so near that it can no longer be
  // cancelled online: first that it is paid and booked, then the rest. The
  // page opened with "Ya no se puede cancelar online" and never said so.
  if (info.state === "too_late" && paid && back === "ok") {
    return shell(
      <div role="status" data-test="paid-too-late" className="space-y-4">
        <Check className="w-12 h-12 text-green-600 mx-auto" aria-hidden="true" />
        <h1 className="text-xl font-semibold">{t("publicPages.appointment.paidTitle")}</h1>
        {details}
        <CalendarLinks calendar={safeCalendar(info.calendar)} />
        <p className="text-sm text-gray-600">
          {sentences(
            info.payment.kind === "deposit" && t("publicPages.appointment.restAtSalon"),
            t("publicPages.appointment.paidTooLate"),
          )}
        </p>
        {callSalon}
      </div>,
    );
  }

  if (moved && (info.state === "cancellable" || info.state === "too_late")) {
    return shell(
      <div role="status" data-test="move-done" className="space-y-4">
        <Check className="w-12 h-12 text-green-600 mx-auto" aria-hidden="true" />
        <h1 className="text-xl font-semibold">{t("publicPages.appointment.movedTitle")}</h1>
        {details}
        <CalendarLinks calendar={safeCalendar(info.calendar)} />
        <p className="text-sm text-gray-600">
          {sentences(
            info.status === "pending"
              ? t("publicPages.appointment.movedPending", { salon: info.salonName })
              : t("publicPages.appointment.salonTold", { salon: info.salonName }),
            paid && amount && t("publicPages.appointment.movedPaid", { amount }),
            t("publicPages.appointment.moveUsed"),
          )}
        </p>
        {callSalon}
      </div>,
    );
  }

  if (info.state === "too_late") {
    return shell(
      <div data-test="cancel-too-late" className="space-y-4">
        <Phone className="w-10 h-10 text-gray-500 mx-auto" aria-hidden="true" />
        <h1 className="text-xl font-semibold">{t("publicPages.appointment.tooLateTitle")}</h1>
        {details}
        <p className="text-sm text-gray-600">
          {sentences(
            info.salonPhone
              ? t("publicPages.appointment.tooLateCall", { phone: info.salonPhone })
              : t("publicPages.appointment.tooLateNoPhone"),
            info.minCancelHours > 0 &&
              (info.minCancelHours === 1
                ? t("publicPages.appointment.noticeOne", { salon: info.salonName, hours: info.minCancelHours })
                : t("publicPages.appointment.noticeMany", { salon: info.salonName, hours: info.minCancelHours })),
            paid &&
              (amount
                ? t("publicPages.appointment.paidOnlineAmount", { what, amount })
                : t("publicPages.appointment.paidOnline", { what })),
          )}
        </p>
        {callSalon}
      </div>,
    );
  }

  if (info.state === "closed") {
    return shell(
      <div data-test="cancel-closed" className="space-y-4">
        <CalendarX className="w-10 h-10 text-gray-500 mx-auto" aria-hidden="true" />
        <h1 className="text-xl font-semibold">{t("publicPages.appointment.closedTitle")}</h1>
        {details}
        <p className="text-sm text-gray-600">{t("publicPages.appointment.closedBody")}</p>
        {callSalon}
      </div>,
    );
  }

  const mayMove = info.move?.state === "open";
  if (moving && mayMove) {
    return shell(
      <div className="space-y-4">
        <CalendarClock className="w-10 h-10 text-purple-600 mx-auto" aria-hidden="true" />
        <h1 className="text-xl font-semibold">{t("publicPages.appointment.moveTitle")}</h1>
        {details}
        <MoveAppointment
          token={token}
          info={info}
          dateLocale={dateLocale}
          onBack={() => setMoving(false)}
          onMoved={(after) => {
            const now = after as CancelLinkInfo;
            // Changed meanwhile (cancelled, moved in another tab): how it stands.
            setMoved(now.move?.state === "used" || now.state === "too_late");
            setMoving(false);
            setInfo(now);
          }}
        />
      </div>,
    );
  }

  return shell(
    <div data-test="cancel-ready" className="space-y-4">
      {paid && back === "ok" ? (
        <Check className="w-12 h-12 text-green-600 mx-auto" aria-hidden="true" />
      ) : (
        <CalendarX className="w-10 h-10 text-gray-500 mx-auto" aria-hidden="true" />
      )}
      <h1 className="text-xl font-semibold">
        {paid && back === "ok"
          ? t("publicPages.appointment.paidTitle")
          : mayMove
            ? t("publicPages.appointment.moveOrCancelTitle")
            : t("publicPages.appointment.askTitle")}
      </h1>
      {details}
      {paid && back === "ok" && <CalendarLinks calendar={safeCalendar(info.calendar)} />}
      <p className="text-sm text-gray-600">
        {sentences(
          graceUntil &&
            (mayMove
              ? t("publicPages.appointment.graceMoveUntil", { time: graceUntil })
              : t("publicPages.appointment.graceUntil", { time: graceUntil })),
          paid
            ? t("publicPages.appointment.refundIfCancelled", {
                amount: amount || t("publicPages.appointment.whatYouPaid"),
              })
            : t("publicPages.appointment.freesSlot", { salon: info.salonName }),
          mayMove
            ? false
            : info.move?.state === "used"
              ? t("publicPages.appointment.moveUsed")
              : info.acceptsBookings === false || info.move?.state === "call"
                ? t("publicPages.appointment.toChangeDayCall")
                : t("publicPages.appointment.toChangeDay"),
          paid && info.payment.kind === "deposit" && t("publicPages.appointment.restAtSalon"),
        )}
      </p>
      {mayMove && !asking && (
        <button
          type="button"
          onClick={() => setMoving(true)}
          disabled={sending}
          data-test="move-open"
          className="w-full rounded-lg bg-purple-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-purple-700 disabled:opacity-60"
        >
          {t("publicPages.appointment.moveButton")}
        </button>
      )}
      {(mayMove || (paid && back === "ok")) && !asking ? (
        // She may have come for something else (to change the day, to read
        // that it is booked): the button only asks.
        <button
          type="button"
          onClick={() => setAsking(true)}
          data-test="cancel-ask"
          className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-900 hover:bg-gray-50"
        >
          {t("publicPages.appointment.cancelButton")}
        </button>
      ) : (
        <>
          {asking && <p className="text-sm font-medium text-gray-900">{t("publicPages.appointment.askTitle")}</p>}
          <button
            type="button"
            onClick={cancel}
            disabled={sending}
            data-test="cancel-confirm"
            className="w-full rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60"
          >
            {sending
              ? t("publicPages.common.oneMoment")
              : asking
                ? t("publicPages.appointment.cancelYes")
                : t("publicPages.appointment.cancelButton")}
          </button>
          {asking && (
            <button
              type="button"
              onClick={() => setAsking(false)}
              disabled={sending}
              className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-900 hover:bg-gray-50 disabled:opacity-60"
            >
              {t("publicPages.appointment.cancelNo")}
            </button>
          )}
        </>
      )}
    </div>,
  );
}
