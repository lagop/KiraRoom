/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/money-format.spec.ts
 *
 * The panel's money helpers take the salon's format ({ currency, locale },
 * useSalonMoney in salon-money.ts) last, the default country's when none is
 * given. This holds that:
 *  - with no format, each writes, character for character, what it wrote
 *    before (the old code is copied below as it was);
 *  - with a Spanish salon's format, the same (bar prices-tax-example, whose
 *    hand-made "€" used a plain space where Intl puts a no-break space);
 *  - with another salon's format, its currency and locale.
 */
import { moneyFormatOf } from "@kira/shared";
import { currencySymbol, formatMoneyCentsGrouped, formatNumber, resolveMoneyFormat } from "./money-format";
import * as payments from "./payments-format";
import * as posDiscounts from "./pos-discounts";
import * as promotions from "./promotions-format";
import * as bookingPayment from "./booking-payment";
import * as giftCards from "./gift-cards";
import * as posCart from "./pos-cart";
import * as commissions from "./commissions-format";
import * as analytics from "./analytics-format";
import * as seo from "./salon-seo";
import * as onlineBooking from "./online-booking-state";
import * as taxExample from "./prices-tax-example";

let pass = 0;
let fail = 0;
function check(label: string, actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`);
  }
}

// ── the code as it was ──────────────────────────────────────────────────
const L = ["es", "ES"].join("-");
const C = ["E", "UR"].join("");
const oldIntl = (cents: number) => new Intl.NumberFormat(L, { style: "currency", currency: C }).format(cents / 100);
const oldCommission = (cents: number) =>
  new Intl.NumberFormat(L, {
    style: "currency",
    currency: C,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    ...({ useGrouping: "always" } as unknown as Intl.NumberFormatOptions),
  }).format(Math.round(cents) / 100);
const oldAnalytics = (cents: number) => {
  const e = cents / 100;
  return new Intl.NumberFormat(L, {
    style: "currency",
    currency: C,
    minimumFractionDigits: Number.isInteger(e) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(e);
};
const oldTaxExample = (cents: number) => {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.round(cents));
  const euros = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}${euros},${String(abs % 100).padStart(2, "0")} €`;
};

const AMOUNTS = [0, 1, 50, 1250, 3500, 123456, 1234567, -100];
const SPAIN = moneyFormatOf({ country: "ES", currency: C });
const OTHER = { locale: "en-US", currency: "USD" };

console.log("=== the format ===");
check("the default is Spain's", resolveMoneyFormat(), { locale: L, currency: C });
check("a Spanish salon is the default", SPAIN, { currency: C, locale: L });
check("€ for Spain", currencySymbol(), "€");
check("$ for US dollars", currencySymbol(OTHER), "$");
check("a stored code that is not ISO is shown as it is", currencySymbol({ currency: "XX1" }), "XX1");
check("numbers in the locale", [formatNumber(37.5), formatNumber(37.5, OTHER)], ["37,5", "37.5"]);

console.log("\n=== no format, and a Spanish salon: as before ===");
for (const f of [undefined, SPAIN]) {
  const tag = f ? "Spanish salon" : "no format";
  check(`${tag}: payments`, AMOUNTS.map((c) => payments.formatEuros(c, f)), AMOUNTS.map(oldIntl));
  check(`${tag}: pos discounts`, AMOUNTS.map((c) => posDiscounts.formatEuros(c, f)), AMOUNTS.map(oldIntl));
  check(`${tag}: booking payment`, AMOUNTS.map((c) => bookingPayment.euros(c, f)), AMOUNTS.map(oldIntl));
  check(`${tag}: gift cards`, AMOUNTS.map((c) => giftCards.formatCents(c, f)), AMOUNTS.map(oldIntl));
  check(`${tag}: pos cart`, AMOUNTS.map((c) => posCart.euros(c, f)), AMOUNTS.map(oldIntl));
  check(`${tag}: promotions (euros)`, AMOUNTS.map((c) => promotions.formatEuros(c / 100, f)), AMOUNTS.map(oldIntl));
  check(`${tag}: promotion discount`, promotions.discountLabel("FIXED", 5, f), oldIntl(500));
  check(`${tag}: seo price`, seo.formatPrice(35, f?.currency, f?.locale), oldIntl(3500));
  check(`${tag}: commissions`, AMOUNTS.map((c) => commissions.formatCommissionCents(c, f)), AMOUNTS.map(oldCommission));
  check(`${tag}: commission share`, commissions.commissionShare(1, 8, f), "12,5 %");
  check(`${tag}: analytics`, AMOUNTS.map((c) => analytics.formatCents(c, f)), AMOUNTS.map(oldAnalytics));
  check(`${tag}: analytics rate`, analytics.formatRate(37.5, f), "37,5 %");
}
check("no format: tax example as before", AMOUNTS.map((c) => taxExample.formatEuros(c)), AMOUNTS.map(oldTaxExample));
check(
  "Spanish salon: tax example the same but for the no-break space",
  AMOUNTS.map((c) => taxExample.formatEuros(c, SPAIN).replace(/ /g, " ")),
  AMOUNTS.map(oldTaxExample),
);
check("grouped = the commissions' formatter", formatMoneyCentsGrouped(123456), oldCommission(123456));

console.log("\n=== another salon: its currency and locale ===");
check("payments", payments.formatEuros(123456, OTHER), "$1,234.56");
check("pos discounts", posDiscounts.formatEuros(500, OTHER), "$5.00");
check("booking payment", bookingPayment.euros(1500, OTHER), "$15.00");
check("gift cards", giftCards.formatCents(2550, OTHER), "$25.50");
check("pos cart", posCart.euros(1250, OTHER), "$12.50");
check("promotions", promotions.discountLabel("FIXED", 5, OTHER), "$5.00");
check("seo price", seo.formatPrice(35, "USD", "en-US"), "$35.00");
check("commissions", commissions.formatCommissionCents(123456, OTHER), "$1,234.56");
check("commission share", commissions.commissionShare(1, 8, OTHER), "12.5 %");
check("analytics", [analytics.formatCents(120000, OTHER), analytics.formatCents(1250, OTHER)], ["$1,200", "$12.50"]);
check("analytics rate", analytics.formatRate(37.5, OTHER), "37.5 %");
check("tax example", taxExample.formatEuros(123456, OTHER), "$1,234.56");
check(
  "the service's price hint",
  taxExample.clientPriceHint(30, 21, false, "IVA", OTHER)?.params.price,
  "$36.30",
);

console.log("\n=== online payments given back ===");
const refunded = { onlineRefund: { refundedCents: 1250 } };
check("Spanish by default", onlineBooking.onlineRefundNotice(refunded)?.description, `Se han devuelto ${oldIntl(1250)} a la clienta (puede tardar unos días en verse en su tarjeta).`);
check("in the salon's currency", onlineBooking.onlineRefundNotice(refunded, undefined, OTHER)?.description.startsWith("Se han devuelto $12.50 a la clienta"), true);
const appt = { onlinePayment: { paidCents: 1250, refundedCents: 0, refundPendingCents: 0, refundFailed: true } };
const failed = onlineBooking.onlineRefundState(appt)?.text ?? "";
check("the file's state writes the amount the Spanish way", failed.includes(oldIntl(1250)), true);
check("and in the salon's currency", (onlineBooking.onlineRefundState(appt, "en-US", undefined, "USD")?.text ?? "").includes("$12.50"), true);

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
