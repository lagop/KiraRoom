/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/money-screens-pos.spec.ts
 *
 * "Caja y cobros" write money the salon's way: the till, its cash drawer and
 * receipts, Pagos, Tarjetas regalo, the booking payment step and the public
 * pages (salon web, embedded widget, demo widget).
 *
 *  - Source: every call to a money helper in those screens passes the
 *    salon's format last (useSalonMoney() in the panel, moneyFormatOf(...)
 *    of the public payload on the public pages), and no "€" is typed by hand
 *    next to an amount field. Kept on purpose: the coin breakdown of the cash
 *    count (euro coins and notes) and the cancel-link page, whose payload has
 *    no currency (TODO(money)); it has carried it since the dates leftovers.
 *  - Behaviour: a Spanish salon reads what it always read; another salon its
 *    own currency.
 */
import * as fs from "fs";
import * as path from "path";
import { currencySymbol, formatMoney, formatNumber, moneyFormatOf } from "./money-format";
import * as posCart from "./pos-cart";
import * as posDiscounts from "./pos-discounts";
import * as payments from "./payments-format";
import * as giftCards from "./gift-cards";
import * as bookingPayment from "./booking-payment";
import * as seo from "./salon-seo";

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

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
const EURO = "€";

/** The calls to `fn(` in `src` (not `.fn(`, not its definition or import), with their full text. */
function callsOf(src: string, fn: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`(?<![\\w.$])${fn}\\(`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const lineStart = src.lastIndexOf("\n", m.index) + 1;
    const line = src.slice(lineStart, src.indexOf("\n", m.index));
    if (/^\s*(import|export function|function)\b/.test(line)) continue;
    let depth = 0;
    let i = m.index + m[0].length - 1;
    for (; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")" && --depth === 0) break;
    }
    out.push(src.slice(m.index, i + 1));
  }
  return out;
}

/** Every call passes `arg` last, bar those `allowed` lets through (by their text). */
function passesFormat(file: string, fn: string, arg: string, allowed: (call: string) => boolean = () => false) {
  const calls = callsOf(read(file), fn);
  const missing = calls.filter((c) => !c.replace(/\s+/g, " ").endsWith(`, ${arg})`) && !allowed(c));
  check(`${file}: ${calls.length} ${fn}() calls pass ${arg}`, calls.length > 0 && missing, []);
}

console.log("\nPanel screens pass useSalonMoney()");
const panel: Array<[string, string]> = [
  ["app/dashboard/pos/page.tsx", "formatEuros"],
  ["app/dashboard/pos/components/cash-drawer.tsx", "euros"],
  ["app/dashboard/pos/components/cash-session-report.tsx", "euros"],
  ["app/dashboard/pos/components/sale-receipt.tsx", "euros"],
  ["app/dashboard/pos/components/tender-panel.tsx", "euros"],
  ["app/dashboard/pos/components/discount-editor.tsx", "formatEuros"],
  ["app/dashboard/pos/components/appointment-selector.tsx", "formatMoneyCents"],
  ["app/dashboard/pos/products/page.tsx", "formatMoney"],
  ["app/dashboard/payments/page.tsx", "formatEuros"],
  ["app/dashboard/gift-cards/page.tsx", "formatCents"],
];
for (const [file, fn] of panel) {
  check(`${file} asks useSalonMoney()`, /const money = useSalonMoney\(\)/.test(read(file)), true);
  // The coin breakdown of the cash count: euro coins and notes, stays in euros.
  passesFormat(file, fn, "money", (c) => c === "euros(Number(cents) * pieces)");
}

console.log("\nNo hand-typed euro sign next to amounts");
const tender = read("app/dashboard/pos/components/tender-panel.tsx");
check("tender-panel: no fixed sign", tender.includes(`>${EURO}<`), false);
check("tender-panel: currencySymbol(money) twice", tender.split("{currencySymbol(money)}").length - 1, 2);
const editor = read("app/dashboard/pos/components/discount-editor.tsx");
check("discount-editor: no fixed sign", editor.includes(`"${EURO}"`), false);
check("discount-editor: currencySymbol(money)", editor.includes(`"%" : currencySymbol(money)`), true);
const paymentsPage = read("app/dashboard/payments/page.tsx");
check("payments: wallet amount label", paymentsPage.includes(`(${EURO})`), false);
check("payments: wallet amount label uses the symbol", paymentsPage.includes("({currencySymbol(money)})"), true);
const products = read("app/dashboard/pos/products/page.tsx");
check("products: no toLocaleString of its own", /toLocaleString\(/.test(products), false);

console.log("\nPublic pages use the salon's format from their payload");
const choice = read("components/booking/payment-choice.tsx");
passesFormat("components/booking/payment-choice.tsx", "euros", "money");
check("payment-choice takes money", /money\?: MoneyFormat/.test(choice), true);
for (const file of ["app/embed/[token]/page.tsx", "app/sites/[salonName]/salon-booking-page.tsx"]) {
  const src = read(file);
  check(`${file}: moneyFormatOf(...)`, /const money = moneyFormatOf\(/.test(src), true);
  passesFormat(file, "euros", "money");
  passesFormat(file, "formatPrice", "money.locale");
  check(`${file}: BookingPaymentChoice gets money`, src.includes("money={money}"), true);
}
const cita = read("app/public/cita/[token]/page.tsx");
// Its payload says the salon's currency since the dates leftovers.
check("public/cita: the amount in the salon's currency", cita.includes("euros(info.payment.amountCents, money)"), true);
const widget = read("src/components/booking/BookingWidget.tsx");
check("BookingWidget: no {service.price}€", widget.includes(`{service.price}${EURO}`), false);
passesFormat("src/components/booking/BookingWidget.tsx", "formatNumber", "moneyOf(service)", (c) =>
  c.endsWith("moneyOf(selectedService))"),
);

console.log("\nA Spanish salon reads what it always read");
const es = moneyFormatOf({ country: "ES", currency: "EUR" });
const nb = (s: string) => s.replace(/ /g, " ");
check("symbol", currencySymbol(es), EURO);
check("till amount", nb(posCart.euros(3550, es)), `35,50 ${EURO}`);
check("discount", nb(posDiscounts.formatEuros(1000, es)), `10,00 ${EURO}`);
check("payments", nb(payments.formatEuros(12345, es)), `123,45 ${EURO}`);
check("gift card", nb(giftCards.formatCents(5000, es)), `50,00 ${EURO}`);
check("booking payment", nb(bookingPayment.euros(1500, es)), `15,00 ${EURO}`);
check("same with no format", posCart.euros(3550, es), posCart.euros(3550));
// products/page.tsx wrote Number(price).toLocaleString in Spain's locale and euros.
const old = (v: number | string) => Number(v ?? 0).toLocaleString(es.locale as string, { style: "currency", currency: es.currency as string });
check("product price (string)", formatMoney("12.50", es), old("12.50"));
check("product price (number)", formatMoney(1234.5, es), old(1234.5));
check("web price", seo.formatPrice(35, es.currency, es.locale), seo.formatPrice(35, "EUR"));
// The demo widget: "35€", as {service.price}€ wrote it.
const demo = moneyFormatOf({ currency: "EUR" });
check("demo widget price", `${formatNumber(35, demo)}${currencySymbol(demo)}`, `35${EURO}`);
check("demo widget price 1500", `${formatNumber(1500, demo)}${currencySymbol(demo)}`, `1500${EURO}`);

console.log("\nAnother salon reads its own currency");
const mx = { currency: "MXN", locale: "es-MX" };
check("symbol", currencySymbol(mx), "$");
check("till amount", posCart.euros(3550, mx), "$35.50");
check("payments", payments.formatEuros(123456, mx), "$1,234.56");
check("booking payment", bookingPayment.euros(1500, mx), "$15.00");
check("web price", seo.formatPrice(35, mx.currency, mx.locale), "$35.00");
check("demo widget price", `${formatNumber(35, mx)}${currencySymbol(mx)}`, "35$");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
