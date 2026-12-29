/**
 * What the panel says about a booking paid online: waiting for her payment,
 * or paid and how much the salon holds.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/online-booking-state.spec.ts
 */
import { depositStateKey, holdUntilLabel, isAwaitingOnlinePayment, onlineKindLabel, onlineRefundNotice, paidOnlineCents, onlineRefundState } from "./online-booking-state";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}`, detail ?? "");
  }
}

const held = { onlinePaymentKind: "deposit", paymentHoldUntil: "2026-11-10T10:36:00.000Z", depositPaid: false, depositAmount: 1500, totalAmount: 6000, amountPaid: 0 };
const paidDeposit = { onlinePaymentKind: "deposit", paymentHoldUntil: null, depositPaid: true, depositAmount: 1500, totalAmount: 6000, amountPaid: 1500 };
const paidFull = { onlinePaymentKind: "full", paymentHoldUntil: null, depositPaid: false, totalAmount: 6000, amountPaid: 6000 };

console.log("\n[waiting for her payment]");
check("held and unpaid is awaiting", isAwaitingOnlinePayment(held));
check("paid, never held, or nothing at all is not", !isAwaitingOnlinePayment(paidDeposit) && !isAwaitingOnlinePayment({}) && !isAwaitingOnlinePayment(null) && !isAwaitingOnlinePayment(undefined));
check("the hold time is shown as hours and minutes", /^\d{2}:\d{2}$/.test(holdUntilLabel(held) ?? ""), holdUntilLabel(held));
check("no hold, or a bad date, shows nothing", holdUntilLabel(paidDeposit) === null && holdUntilLabel({ paymentHoldUntil: "nope" }) === null);

console.log("\n[what the salon holds]");
check("a paid señal: the señal", paidOnlineCents(paidDeposit) === 1500);
check("a prepaid service: the whole price", paidOnlineCents(paidFull) === 6000);
check("still held: nothing is held yet", paidOnlineCents(held) === 0);
check("never paid online: nothing, even if she paid at the till", paidOnlineCents({ amountPaid: 3000 }) === 0 && paidOnlineCents(null) === 0);
check("never more than was paid (a part was already given back)", paidOnlineCents({ ...paidDeposit, amountPaid: 500 }) === 500);
check("amounts as the API sends them (strings) are read", paidOnlineCents({ ...paidDeposit, depositAmount: "1500", amountPaid: "1500.00" }) === 1500);
check("the kind in words", onlineKindLabel(paidFull) === "el servicio completo" && onlineKindLabel(paidDeposit) === "la señal" && onlineKindLabel({}) === "la señal");

console.log("\n[what a cancellation says about her money]");
check("nothing paid online: no notice", onlineRefundNotice({ id: "a" }) === null && onlineRefundNotice(null) === null && onlineRefundNotice({ onlineRefund: { refundedCents: 0, failed: 0 } }) === null);
check("given back: how much", /15,00/.test(onlineRefundNotice({ onlineRefund: { refundedCents: 1500, failed: 0 } })?.description ?? ""));
check("could not be given back: a warning for the salon to act", onlineRefundNotice({ onlineRefund: { refundedCents: 0, failed: 1 } })?.variant === "destructive");
check("a part given back and a part not: still the warning", onlineRefundNotice({ onlineRefund: { refundedCents: 800, failed: 1 } })?.variant === "destructive");

console.log("\n[a cancelled booking: what went back]");
const refunded = {
  onlinePaymentKind: "deposit",
  depositAmount: 500,
  amountPaid: 0,
  onlinePayment: { paidCents: 500, refundedCents: 500, refundPendingCents: 0, refundFailed: false, refundedAt: "2026-11-15T11:00:00.000Z" },
};
const r = onlineRefundState(refunded);
// \s: the amount is written by Intl, with a no-break space before the €.
check("given back: the amount, what it was and when", r?.tone === "done" && /5,00\s€/.test(r.text) && /la señal/.test(r.text) && /15 de noviembre/.test(r.text), r);
const part = onlineRefundState({ ...refunded, onlinePayment: { ...refunded.onlinePayment, refundedCents: 200 } });
check("a part given back: of how much", /2,00\s€ de 5,00\s€/.test(part?.text ?? ""), part);
check(
  "Stripe refused it: tell the salon to do it",
  onlineRefundState({ onlinePaymentKind: "full", onlinePayment: { paidCents: 5445, refundedCents: 0, refundPendingCents: 0, refundFailed: true, refundedAt: null } })?.tone === "failed",
);
check(
  "asked back, not confirmed yet",
  onlineRefundState({ ...refunded, onlinePayment: { paidCents: 500, refundedCents: 0, refundPendingCents: 500, refundFailed: false, refundedAt: null } })?.tone === "pending",
);
check(
  "nothing given back, or never paid online: nothing",
  onlineRefundState({ ...refunded, onlinePayment: { paidCents: 500, refundedCents: 0, refundPendingCents: 0, refundFailed: false, refundedAt: null } }) === null &&
    onlineRefundState({}) === null,
);
check(
  "a prepaid visit counts what she paid, tax included (chargeTotal)",
  paidOnlineCents({ onlinePaymentKind: "full", totalAmount: 4500, chargeTotal: 5445, amountPaid: 5445 }) === 5445,
);

console.log("\n[how the deposit stands]");
const online = (refundedCents: number, refundPendingCents = 0) => ({ ...paidDeposit, onlinePayment: { paidCents: 1500, refundedCents, refundPendingCents, refundFailed: false, refundedAt: null } });
check("pending until paid", depositStateKey(held) === "deposit_pending");
check("paid, at the till or online", depositStateKey(paidDeposit) === "deposit_paid" && depositStateKey(online(0)) === "deposit_paid");
check("given back: not \"pagada\"", depositStateKey(online(1500)) === "deposit_refunded");
check("on its way back", depositStateKey(online(0, 1500)) === "deposit_refunding");
check("part of it given back: still paid", depositStateKey(online(500)) === "deposit_paid");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
