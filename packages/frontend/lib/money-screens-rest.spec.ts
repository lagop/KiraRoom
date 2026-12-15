/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/money-screens-rest.spec.ts
 *
 * Analítica, Comisiones, Mis comisiones, Promociones, Fidelización,
 * Campañas de email and Cobros online write money the salon's way: each one
 * asks useSalonMoney() and hands its format to every money helper it calls.
 * Read from the source, so a call added later without the format fails here.
 * Plus what the touched helpers write: Spanish exactly as before, another
 * salon in its own currency.
 */
import * as fs from "fs";
import * as path from "path";
import { moneyFormatOf } from "@kira/shared";
import { currencySymbol, formatMoneyCents } from "./money-format";
import * as promotions from "./promotions-format";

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

const root = path.join(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

/** Every call to one of `helpers` in `src`, with its arguments as written. */
function calls(src: string, helpers: string[]): Array<{ name: string; args: string }> {
  const out: Array<{ name: string; args: string }> = [];
  const re = new RegExp(`(?<![\\w.])(${helpers.join("|")})\\(`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const lineStart = src.lastIndexOf("\n", m.index) + 1;
    const line = src.slice(lineStart, src.indexOf("\n", m.index));
    if (/^\s*import\b/.test(line) || /^\s*(export\s+)?function\s/.test(line)) continue;
    let j = m.index + m[0].length;
    let depth = 1;
    while (depth > 0 && j < src.length) {
      const c = src[j];
      if (c === "(" || c === "[" || c === "{") depth += 1;
      else if (c === ")" || c === "]" || c === "}") depth -= 1;
      j += 1;
    }
    out.push({ name: m[1], args: src.slice(m.index + m[0].length, j - 1) });
  }
  return out;
}

const SCREENS: Array<{ file: string; helpers: string[] }> = [
  { file: "app/dashboard/analytics/components/ClientsTab.tsx", helpers: ["formatRate"] },
  { file: "app/dashboard/analytics/components/DailyChart.tsx", helpers: ["formatCents"] },
  { file: "app/dashboard/analytics/components/KeyInsights.tsx", helpers: ["formatRate"] },
  { file: "app/dashboard/analytics/components/ProfessionalsTab.tsx", helpers: ["formatCents", "formatRate"] },
  { file: "app/dashboard/analytics/components/RevenueChart.tsx", helpers: ["formatCents"] },
  { file: "app/dashboard/analytics/components/ServiceCharts.tsx", helpers: ["formatCents"] },
  { file: "app/dashboard/analytics/components/StatsGrid.tsx", helpers: ["formatCents"] },
  { file: "app/dashboard/analytics/components/StatusDonut.tsx", helpers: ["formatRate"] },
  { file: "app/dashboard/analytics/components/StatusEvolution.tsx", helpers: ["formatRate"] },
  { file: "app/dashboard/commissions/page.tsx", helpers: ["formatCommissionCents", "commissionShare"] },
  { file: "app/dashboard/mis-comisiones/page.tsx", helpers: ["formatCommissionCents"] },
  { file: "app/dashboard/promotions/page.tsx", helpers: ["discountLabel", "formatEuros", "usesLabel"] },
  { file: "app/dashboard/email-campaigns/page.tsx", helpers: ["discountLabel"] },
  { file: "app/dashboard/loyalty/page.tsx", helpers: ["euros"] },
  { file: "app/dashboard/settings/cobros-online/page.tsx", helpers: ["euros"] },
];

console.log("\n=== each screen hands the salon's format to its money helpers ===");
for (const { file, helpers } of SCREENS) {
  const src = read(file);
  check(`${file} asks useSalonMoney()`, /const money = useSalonMoney\(\);/.test(src), true);
  const found = calls(src, helpers);
  check(`${file} calls its money helpers`, found.length > 0, true);
  const without = found.filter((c) => !/(^|,)\s*money,?\s*$/.test(c.args)).map((c) => `${c.name}(${c.args.trim()})`);
  check(`${file}: every call passes the format`, without, []);
}

console.log("\n=== no money written by hand on these screens ===");
const ES = ["es", "ES"].join("-");
const EURO = String.fromCharCode(0x20ac);
const loyalty = read("app/dashboard/loyalty/page.tsx");
check("Fidelización has no Spanish-only currency formatter", loyalty.includes(`NumberFormat("${ES}"`), false);
check(`Fidelización writes no "${EURO}" by hand`, loyalty.split("\n").filter((l) => l.includes(EURO)), []);
check("the amount field's sign is the salon's", loyalty.includes("{currencySymbol(money)}"), true);
const commissions = read("app/dashboard/commissions/page.tsx");
check("Comisiones' formatCurrency takes the format", /formatCurrency = \(cents[^)]*\) => formatCommissionCents\(cents, money\)/.test(commissions), true);

console.log("\n=== what the screens now write ===");
const SPAIN = moneyFormatOf({ country: "ES" });
const OTHER = { currency: "USD", locale: "en-US" };
const oldIntl = (cents: number) =>
  new Intl.NumberFormat(ES, { style: "currency", currency: ["E", "UR"].join("") }).format(cents / 100);
check("Fidelización amounts: Spanish exactly as before", [500, 123456, 0].map((c) => formatMoneyCents(c, SPAIN)), [500, 123456, 0].map(oldIntl));
check("Fidelización amounts: another salon", formatMoneyCents(500, OTHER), "$5.00");
check("the amount field's sign: Spain", currencySymbol(SPAIN), EURO);
check("the amount field's sign: another salon", currencySymbol(OTHER), "$");
check("uses with what they took off: Spanish as before", promotions.usesLabel(3, 10, 12), `3 / 10 · ${oldIntl(1200)}`);
check("…the same with the Spanish salon's format", promotions.usesLabel(3, 10, 12, SPAIN), `3 / 10 · ${oldIntl(1200)}`);
check("…and in another salon's currency", promotions.usesLabel(3, null, 12, OTHER), "3 · $12.00");
check("uses with nothing taken off stay a count", promotions.usesLabel(3, 10, 0, OTHER), "3 / 10");
check("discount label in another salon's currency", promotions.discountLabel("FIXED", 5, OTHER), "$5.00");
check("a percentage stays a percentage", promotions.discountLabel("PERCENTAGE", 10, OTHER), "10 %");

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
