/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/dates-screens-pos.spec.ts
 *
 * "Caja, cobros, marketing y copiloto" write dates and plain numbers the
 * salon's way: the till (appointment picker, cash drawer and its report,
 * discounts), Pagos, Tarjetas regalo, Fidelización, Reseñas, WhatsApp
 * campaigns, Conversaciones, the copilot (briefing, history, usage),
 * Comisiones and Mis comisiones, Promociones, Analítica, the pending-payments
 * notice and the account screens (delete salon, support access, devices,
 * two-factor).
 *
 *  - Source: no "es-ES" is left in those screens; each asks
 *    useSalonDateLocale() and passes it to every date or number call.
 *  - Behaviour: a Spanish salon reads what it always read; the two number
 *    helpers (discount percent, commission rate) follow the locale given.
 */
import * as fs from "fs";
import * as path from "path";
import { describeDiscount } from "./pos-discounts";
import { formatPercent } from "./commissions-format";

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
const plain = (s: string) => s.replace(/[  ]/g, " ");

/** The calls to `fn(` (or `.fn(` when `method`) in `src`, not its definition or import, with their full text. */
function callsOf(src: string, fn: string, method = false): string[] {
  const out: string[] = [];
  const re = new RegExp(method ? `\\.${fn}\\(` : `(?<![\\w.$])${fn}\\(`, "g");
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

/** Helpers (pure or local) that take the locale; their calls must name it. */
const HELPERS = [
  "formatCommissionDay",
  "formatPercent",
  "formatPromotionDate",
  "formatPeriod",
  "formatPercentChange",
  "formatMonth",
  "formatMonthRange",
  "lastUsedText",
  "recoveryCodesFile",
  "describeDiscount",
  "salonDateTime",
  "changeLine",
  "longDate",
  "when",
  "lastUse",
  "conversationLabel",
  "formatDateTime",
];
const METHODS = ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"];

/** A call names the locale: the salon's (dateLocale) or, inside a helper, its parameter. */
const namesLocale = (call: string) => /\b(dateLocale|locale)\b/.test(call);

/** Kept on purpose, by their text. */
const KEPT: Array<(call: string) => boolean> = [
  // A "YYYY-MM-DD" key in the salon's timezone, not text for people.
  (c) => c.includes('"en-CA"'),
  // The browser's own locale ([]), not a hand-written Spain.
  (c) => /\(\[\]/.test(c),
];

const SCREENS: Array<{ file: string; helpers?: string[] }> = [
  { file: "app/dashboard/pos/components/appointment-selector.tsx" },
  { file: "app/dashboard/pos/components/cash-drawer.tsx" },
  { file: "app/dashboard/pos/components/cash-session-report.tsx" },
  { file: "app/dashboard/pos/components/discount-editor.tsx" },
  { file: "app/dashboard/payments/page.tsx" },
  { file: "app/dashboard/gift-cards/page.tsx" },
  { file: "app/dashboard/loyalty/page.tsx" },
  { file: "app/dashboard/reviews/page.tsx" },
  { file: "app/dashboard/marketing/whatsapp/page.tsx" },
  { file: "app/dashboard/conversaciones/page.tsx" },
  { file: "app/dashboard/copilot/briefing-card.tsx", helpers: ["formatDate"] },
  { file: "app/dashboard/copilot/copilot-panel.tsx" },
  { file: "app/dashboard/copilot/usage/page.tsx" },
  { file: "app/dashboard/commissions/page.tsx" },
  { file: "app/dashboard/mis-comisiones/page.tsx" },
  { file: "app/dashboard/promotions/page.tsx" },
  { file: "app/dashboard/analytics/page.tsx" },
  { file: "app/dashboard/analytics/components/DailyChart.tsx", helpers: ["formatDay"] },
  { file: "app/dashboard/analytics/components/KeyInsights.tsx", helpers: ["formatDay"] },
  { file: "app/dashboard/analytics/components/RevenueChart.tsx" },
  { file: "app/dashboard/analytics/components/StatsGrid.tsx" },
  { file: "app/dashboard/analytics/components/StatusEvolution.tsx" },
  { file: "app/dashboard/analytics/components/Toolbar.tsx" },
  { file: "app/dashboard/components/dashboard/pending-payments-widget.tsx", helpers: ["formatDay"] },
  { file: "src/components/auth/delete-salon-settings.tsx" },
  { file: "src/components/auth/support-access-settings.tsx" },
  { file: "src/components/auth/device-sessions-settings.tsx" },
  { file: "src/components/auth/two-factor-settings.tsx" },
];

console.log("\nScreens write dates the salon's way");
for (const { file, helpers = [] } of SCREENS) {
  const src = read(file);
  check(`${file}: no "es-ES" left`, src.includes('"es-ES"') || src.includes("'es-ES'"), false);
  check(`${file}: asks useSalonDateLocale()`, /const dateLocale = useSalonDateLocale\(\);/.test(src), true);
  const calls = [
    ...[...HELPERS, ...helpers].flatMap((fn) => callsOf(src, fn)),
    ...METHODS.flatMap((fn) => callsOf(src, fn, true)),
  ];
  const missing = calls.filter((c) => !namesLocale(c) && !KEPT.some((k) => k(c)));
  check(`${file}: ${calls.length} date/number calls name the locale`, calls.length > 0 && missing, []);
}

console.log("\nThe discount percent and the commission rate");
check("discount: Spanish salon as always", describeDiscount({ type: "percentage", value: 12.5 }), "12,5 %");
check(
  "discount: Spanish salon, given es-ES",
  describeDiscount({ type: "percentage", value: 12.5 }, {}, "es-ES"),
  describeDiscount({ type: "percentage", value: 12.5 }),
);
check("discount: English salon", describeDiscount({ type: "percentage", value: 12.5 }, {}, "en-GB"), "12.5 %");
check("discount: Mexican salon", describeDiscount({ type: "percentage", value: 1234.5 }, {}, "es-MX"), "1,234.5 %");
check(
  "discount: a fixed amount in the salon's currency",
  plain(describeDiscount({ type: "fixed", value: 500 }, { currency: "MXN", locale: "es-MX" }, "es-MX")),
  "$5.00",
);
check("discount: a fixed amount, Spanish salon", plain(describeDiscount({ type: "fixed", value: 500 })), "5,00 €");
check("rate: Spanish salon as always", formatPercent(12.5), "12,5 %");
check("rate: Spanish salon, given es-ES", formatPercent(12.5, "es-ES"), formatPercent(12.5));
check("rate: English salon", formatPercent(12.5, "en-GB"), "12.5 %");
check("rate: Mexican salon", formatPercent(1234.5, "es-MX"), "1,234.5 %");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
