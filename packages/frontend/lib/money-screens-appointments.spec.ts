/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/money-screens-appointments.spec.ts
 *
 * Citas, clientas, servicios, inicio y multi-local write money the salon's
 * way (useSalonMoney). This holds that:
 *  - the appointment drawer's own helpers (formatEuros, formatCents,
 *    formatRate) write, with no format and with a Spanish salon's, what they
 *    wrote before, and another salon's currency and locale with its format;
 *  - every screen of the batch asks for the salon's format and passes it to
 *    each money helper it calls (read from the source: these are React
 *    screens, not loaded here);
 *  - the hand-typed "€" and "es-ES" number formats are gone from them.
 */
import * as fs from "fs";
import * as path from "path";
import { moneyFormatOf } from "@kira/shared";
import { formatCents, formatEuros, formatRate } from "../app/dashboard/appointments/components/appointment-drawer.utils";
import { currencySymbol, formatMoney, formatMoneyCents, formatNumber } from "./money-format";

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
const plain = (s: string) => s.replace(/ | /g, " ");

const spain = moneyFormatOf({ country: "ES" });
// No Mexican pack yet: the format a Mexican salon will get.
const mexico = { locale: "es-MX", currency: "MXN" };

console.log("appointment drawer helpers");
// What they wrote before this batch, copied as it was.
const oldRate = (rate: number) => `${new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 }).format(rate)} %`;
const oldMoney = (euros: number) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(euros);
for (const euros of [0, 35, 12.5, 1234.56, "19.9"] as const) {
  check(`formatEuros(${euros}) unchanged`, formatEuros(euros), oldMoney(Number(euros)));
  check(`formatEuros(${euros}) Spanish salon`, formatEuros(euros, spain), oldMoney(Number(euros)));
}
for (const cents of [0, 3500, 1250, 123456, "99"] as const) {
  check(`formatCents(${cents}) unchanged`, formatCents(cents), oldMoney(Number(cents) / 100));
  check(`formatCents(${cents}) Spanish salon`, formatCents(cents, spain), oldMoney(Number(cents) / 100));
}
for (const rate of [0, 12.5, 33.333, 1000]) {
  check(`formatRate(${rate}) unchanged`, formatRate(rate), oldRate(rate));
  check(`formatRate(${rate}) Spanish salon`, formatRate(rate, spain), oldRate(rate));
}
check("formatEuros Mexican salon", plain(formatEuros(1234.5, mexico)), "$1,234.50");
check("formatCents Mexican salon", plain(formatCents(123450, mexico)), "$1,234.50");
check("formatRate Mexican salon", formatRate(12.5, mexico), "12.5 %");
check("formatEuros null", plain(formatEuros(null)), "0,00 €");

console.log("the bits the screens build themselves");
// Import preview: the price of a service row (a number).
check("import preview price, Spanish salon", plain(formatMoney(25.5, spain)), "25,50 €");
check("import preview price, Mexican salon", plain(formatMoney(25.5, mexico)), "$25.50");
// Onboarding "Precio (€)": the old code wrote "€" for EUR.
check("price label sign, Spanish salon", currencySymbol({ ...spain, currency: "EUR" }), "€");
check("price label sign, Mexican salon", currencySymbol({ ...mexico, currency: "MXN" }), "$");
// Inicio "6,5 h".
check("hours, Spanish salon", `${formatNumber(390 / 60, spain, { maximumFractionDigits: 1 })} h`, "6,5 h");
check("hours, Mexican salon", `${formatNumber(390 / 60, mexico, { maximumFractionDigits: 1 })} h`, "6.5 h");
// Invoice rectify lines: the invoice's currency in the salon's locale.
check(
  "invoice line, Spanish salon (old toLocaleString)",
  formatMoneyCents(12345, { ...spain, currency: "EUR" }),
  (12345 / 100).toLocaleString("es-ES", { style: "currency", currency: "EUR" }),
);

console.log("screens pass the salon's format");
const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

/** Every call `name(...)` in `src`, with its arguments (balanced parentheses). */
function callsOf(src: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`(?<![\\w.])${name}\\(`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    // Skip declarations and imports.
    const before = src.slice(Math.max(0, m.index - 9), m.index);
    if (/function\s$/.test(before)) continue;
    let depth = 0;
    let i = m.index + name.length;
    for (; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")" && --depth === 0) break;
    }
    out.push(src.slice(m.index + name.length + 1, i));
  }
  return out;
}

const DRAWER = "app/dashboard/appointments/components/appointment-drawer";
const screens: Array<{ file: string; helpers: string[]; hook?: false }> = [
  { file: `${DRAWER}/appointment-drawer.tsx`, helpers: ["formatEuros", "euros", "onlineRefundNotice"] },
  { file: `${DRAWER}/cards/AddonsCard.tsx`, helpers: ["formatEuros"] },
  { file: `${DRAWER}/cards/PaymentSummaryCard.tsx`, helpers: ["formatEuros", "formatCents"] },
  { file: `${DRAWER}/cards/SalonTermsCard.tsx`, helpers: ["formatCents", "formatRate"] },
  { file: `${DRAWER}/cards/ServiceCard.tsx`, helpers: ["formatEuros"] },
  { file: `${DRAWER}/sections/ServicePickerSection.tsx`, helpers: ["formatEuros"] },
  { file: "app/dashboard/appointments/components/StatusChangeDialog.tsx", helpers: ["euros"] },
  { file: "app/dashboard/appointments/page.tsx", helpers: ["formatCents", "onlineRefundNotice", "getTotalPrice"] },
  { file: "app/dashboard/appointments/[id]/page.tsx", helpers: ["formatEuros", "onlineRefundNotice"] },
  { file: "app/dashboard/clients/[id]/page.tsx", helpers: ["formatCents"] },
  { file: "app/dashboard/clients/import/page.tsx", helpers: ["formatMoney"] },
  { file: "app/dashboard/services/page.tsx", helpers: ["formatEuros", "clientPriceHint"] },
  { file: "app/dashboard/page.tsx", helpers: ["formatCents", "formatRate", "formatHours"] },
  { file: "app/dashboard/components/dashboard/pending-payments-widget.tsx", helpers: ["formatCents"] },
  { file: "app/dashboard/multi-location/page.tsx", helpers: ["formatCents", "formatRate"] },
  { file: "app/dashboard/multi-location/consolidated-report.tsx", helpers: ["formatCents", "formatRate"] },
  { file: "app/dashboard/_components/onboarding/OnboardingLinearOverlay.tsx", helpers: ["currencySymbol"] },
  { file: "app/dashboard/billing/invoices/components/invoice-dialogs.tsx", helpers: ["formatCents"] },
];

for (const { file, helpers } of screens) {
  const src = read(file);
  check(`${file} asks for the salon's format`, /const money = useSalonMoney\(\);/.test(src), true);
  for (const helper of helpers) {
    const calls = callsOf(src, helper);
    check(`${file}: ${helper} is called`, calls.length > 0, true);
    const without = calls.filter((args) => !/\bmoney\b/.test(args));
    check(`${file}: every ${helper}(…) gets the format`, without, []);
  }
}

// The drawer's refund state takes the salon's currency (its locale is the language's).
check(
  "drawer passes the currency to onlineRefundState",
  /onlineRefundState\(appointment, t\("libTexts\.locale"\), t, money\.currency\)/.test(read(`${DRAWER}/appointment-drawer.tsx`)),
  true,
);

console.log("no hand-made money left");
const noLiterals = [
  "app/dashboard/appointments/components/appointment-drawer.utils.ts",
  "app/dashboard/page.tsx",
  "app/dashboard/clients/import/page.tsx",
  "app/dashboard/_components/onboarding/OnboardingLinearOverlay.tsx",
];
for (const file of noLiterals) {
  const src = read(file);
  check(`${file}: no Intl.NumberFormat("es-ES")`, /NumberFormat\(\s*["']es-ES/.test(src), false);
  check(`${file}: no "€" typed in code`, /[`"']\s*€|€\s*[`"']|\} €/.test(src.replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "")), false);
}
check(
  "invoice-dialogs: no toLocaleString(\"es-ES\", { style: \"currency\" })",
  /toLocaleString\("es-ES", \{ style: "currency"/.test(read("app/dashboard/billing/invoices/components/invoice-dialogs.tsx")),
  false,
);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
