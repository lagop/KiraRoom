/**
 * The last screens that wrote dates the Spanish way whatever the salon
 * (dates lot leftovers): each now passes the salon's locale; the gift card
 * expiry follows it; the client's cancel page takes the salon's country and
 * currency from GET /public/appointments/:token.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/dates-leftovers.spec.ts
 */
import * as fs from "fs";
import * as path from "path";
import { formatDay } from "./gift-cards";

let passed = 0;
let failed = 0;
function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "✓" : "✗"} ${label}`);
  if (!ok) {
    console.log(`      expected: ${JSON.stringify(expected)}`);
    console.log(`      actual:   ${JSON.stringify(actual)}`);
  }
}

const root = path.join(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

console.log("\n=== gift card expiry ===");
// What it wrote before: "dd/mm/yyyy", by hand.
const before = (day: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
};
for (const day of ["2026-12-31", "2027-01-05", "2026-03-01"]) {
  check(`Spain reads ${day} as before`, formatDay(day), before(day));
}
check("no day", formatDay(null), "—");
check("not a day", formatDay("31/12/2026"), "—");
check("the day itself, in any zone", formatDay("2026-01-01", "es-ES"), "01/01/2026");
check("British order", formatDay("2026-12-31", "en-GB"), "31/12/2026");
check("US order, when a locale asks for it", formatDay("2026-12-31", "en-US"), "12/31/2026");

console.log("\n=== every screen passes the salon's locale ===");
const CALLS: Array<[string, string]> = [
  ["app/dashboard/clients/page.tsx", "formatClientDate(client.createdAt, dateLocale)"],
  ["app/dashboard/components/dashboard/delta-stat-card.tsx", "formatPercentChange(changePercent, dateLocale)"],
  ["app/dashboard/components/dashboard/pending-confirmations-widget.tsx", "formatDay(apt.scheduledDate, { locale: dateLocale })"],
  ["app/dashboard/multi-location/consolidated-report.tsx", "formatPeriod(report.period, dateLocale)"],
  ["src/components/team/member-sessions.tsx", "lastUsedText(s.lastUsedAt, undefined, dateLocale)"],
  ["app/dashboard/professionals/[id]/page.tsx", "formatPercent(rate, dateLocale)"],
  ["app/embed/[token]/page.tsx", "formatBookingDate(lastDay, dateLocale)"],
  ["app/dashboard/gift-cards/page.tsx", "formatDay(detail.expiresOn, dateLocale)"],
];
for (const [file, call] of CALLS) {
  check(`${file}: ${call}`, read(file).includes(call), true);
}
const giftCards = read("app/dashboard/gift-cards/page.tsx");
check(
  "gift cards: every expiry is written with the locale",
  (giftCards.match(/formatDay\(/g) ?? []).length,
  (giftCards.match(/formatDay\([^()]*, dateLocale\)/g) ?? []).length,
);
check("embed: the locale from the salon's country and language", read("app/embed/[token]/page.tsx").includes("dateLocaleOf(config.tenant)"), true);

console.log("\n=== the cancel page writes the salon's way ===");
const cita = read("app/public/cita/[token]/page.tsx");
check("no TODO left", /TODO\((dates|money)\)/.test(cita), false);
check("dates from the salon's country", cita.includes("dateLocaleOf({ country: info.country })"), true);
check("money in the salon's currency", cita.includes("moneyFormatOf({ country: info.country, currency: info.currency })"), true);
check("the amount uses it", cita.includes("euros(info.payment.amountCents, money)"), true);
check("the payment deadline uses it", cita.includes("clockAt(info.payment.holdUntil, dateLocale, info.timezone)"), true);
check("the payload type has them", /country\?: string \| null;\s*language\?: string \| null;\s*currency\?: string \| null;/.test(cita), true);

console.log("\n=== the spec runs with the others ===");
const pkg = JSON.parse(read("package.json"));
check("in the test script", pkg.scripts.test.includes("lib/dates-leftovers.spec.ts"), true);

console.log(`\nPass: ${passed}, Fail: ${failed}`);
if (failed > 0) process.exit(1);
