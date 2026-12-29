/**
 * What the panel says about a booking that is paid online (señal / pago
 * anticipado): still waiting for the client's payment, or paid and what it
 * was. Pure, so it is tested without the browser (online-booking-state.spec.ts).
 *
 * Amounts are cents, as the appointment carries them (`totalAmount`,
 * `amountPaid`, `depositAmount`).
 */
import { translatorFor, type Translate } from "./translate";
import { DEFAULT_LOCALE } from "./date-format";
import { formatMoneyCents, type MoneyFormat } from "./money-format";

const es = translatorFor("es");

/** The appointment fields this reads; any appointment shape with some of them will do. */
export interface OnlineBookingFields {
  onlinePaymentKind?: string | null;
  paymentHoldUntil?: string | null;
  depositPaid?: boolean | null;
  depositAmount?: number | string | null;
  totalAmount?: number | string | null;
  /** The visit in money, tax included (the server's chargeTotal). */
  chargeTotal?: number | string | null;
  amountPaid?: number | string | null;
  onlinePayment?: {
    paidCents?: number | null;
    refundedCents?: number | null;
    refundPendingCents?: number | null;
    refundFailed?: boolean | null;
    refundedAt?: string | null;
  } | null;
}

const fields = (a: unknown): OnlineBookingFields => (a ?? {}) as OnlineBookingFields;
const cents = (v: unknown): number => {
  const n = Math.round(Number(v ?? 0));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Held for her online payment: not a booking yet; it confirms itself when she pays. */
export function isAwaitingOnlinePayment(appointment: unknown): boolean {
  const a = fields(appointment);
  return !!a.paymentHoldUntil && !a.depositPaid;
}

/** "HH:mm" until when the slot is held, in the visitor's clock, or null. */
export function holdUntilLabel(appointment: unknown, locale: string = DEFAULT_LOCALE): string | null {
  const iso = fields(appointment).paymentHoldUntil;
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

/** What the client paid online and the salon still holds, in cents (0: nothing, or never online). */
export function paidOnlineCents(appointment: unknown): number {
  const a = fields(appointment);
  if (!a.onlinePaymentKind || a.paymentHoldUntil) return 0;
  const paid = cents(a.amountPaid);
  // The whole visit is paid in money, tax included: chargeTotal (totalAmount
  // is the catalogue, without the tax for salons whose prices exclude it).
  const online = a.onlinePaymentKind === "full" ? cents(a.chargeTotal ?? a.totalAmount) : cents(a.depositAmount);
  return Math.min(paid, online || paid);
}

/**
 * What a cancellation says about the money it should have given back: nothing
 * when there was none (or it went back), a warning when Stripe could not return
 * some of it and the salon has to. `result` is the cancel response.
 */
export function onlineRefundNotice(
  result: unknown,
  t: Translate = es,
  format: MoneyFormat = {},
): { title: string; description: string; variant?: "destructive" } | null {
  const r = (result as { onlineRefund?: { refundedCents?: number; failed?: number } } | null | undefined)?.onlineRefund;
  if (!r) return null;
  const failed = Number(r.failed ?? 0);
  if (failed > 0) {
    return {
      title: t("libTexts.onlineBooking.refundFailedTitle"),
      description: t("libTexts.onlineBooking.refundFailed"),
      variant: "destructive",
    };
  }
  const cents = cents0(r.refundedCents);
  if (cents <= 0) return null;
  return {
    title: t("libTexts.onlineBooking.refundedTitle"),
    description: t("libTexts.onlineBooking.refunded", { amount: formatMoneyCents(cents, format) }),
  };
}
const cents0 = (v: unknown): number => {
  const n = Math.round(Number(v ?? 0));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * How the deposit stands, as the end of an "appointments.*" text: paid (it
 * stays marked as paid on the appointment even after a cancellation gives it
 * back, so what was refunded online is looked at first), or still pending.
 */
export function depositStateKey(
  appointment: unknown,
): "deposit_refunded" | "deposit_refunding" | "deposit_paid" | "deposit_pending" {
  const a = fields(appointment);
  if (!a.depositPaid) return "deposit_pending";
  const p = a.onlinePayment;
  const paid = cents0(p?.paidCents);
  if (paid > 0 && cents0(p?.refundedCents) >= paid) return "deposit_refunded";
  if (paid > 0 && cents0(p?.refundedCents) + cents0(p?.refundPendingCents) >= paid) return "deposit_refunding";
  return "deposit_paid";
}

/**
 * What became of the online payment once it was given back (a cancellation),
 * for the appointment's file: amountPaid is 0 by then and the file said
 * nothing. Null while nothing was given back nor asked back.
 */
export function onlineRefundState(
  appointment: unknown,
  locale: string = DEFAULT_LOCALE,
  t: Translate = es,
  currency?: string | null,
): { tone: "done" | "pending" | "failed"; text: string } | null {
  const a = fields(appointment);
  const p = a.onlinePayment;
  if (!p) return null;
  const paid = cents0(p.paidCents);
  const refunded = cents0(p.refundedCents);
  const pending = cents0(p.refundPendingCents);
  const what = onlineKindLabel(appointment, t);
  const euro = (c: number) => formatMoneyCents(c, { locale, currency });
  if (p.refundFailed && refunded === 0) {
    return {
      tone: "failed",
      text: t("libTexts.onlineBooking.stateFailed", { what, amount: euro(paid) }),
    };
  }
  if (refunded > 0) {
    const d = p.refundedAt ? new Date(p.refundedAt) : null;
    const when =
      d && !Number.isNaN(d.getTime())
        ? t("libTexts.onlineBooking.onDate", { date: d.toLocaleDateString(locale, { day: "numeric", month: "long" }) })
        : "";
    const part = refunded < paid ? t("libTexts.onlineBooking.ofAmount", { amount: euro(paid) }) : "";
    return {
      tone: "done",
      text: t("libTexts.onlineBooking.stateDone", { amount: euro(refunded), part, what, when }),
    };
  }
  if (pending > 0) {
    return { tone: "pending", text: t("libTexts.onlineBooking.statePending", { amount: euro(pending), what }) };
  }
  return null;
}

/** What was paid online: "señal" or "servicio completo", for a sentence. */
export function onlineKindLabel(appointment: unknown, t: Translate = es): string {
  return fields(appointment).onlinePaymentKind === "full"
    ? t("libTexts.onlineBooking.kindFull")
    : t("libTexts.onlineBooking.kindDeposit");
}
