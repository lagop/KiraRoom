/**
 * Dates the salon's way (lib/date-format.ts): the locale comes from the
 * salon's country and language, and the date helpers take it as their last
 * argument. With no locale, or a Spanish salon's, every helper writes
 * exactly what it wrote before (the old code is copied here to compare).
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/date-format.spec.ts
 */
import * as fs from "fs";
import * as path from "path";
import { DEFAULT_LOCALE, dateLocaleOf } from "./date-format";
import { formatDay, formatMonth, formatMonthRange, formatPercentChange, formatPeriod } from "./analytics-format";
import { formatClientDate } from "./client-form";
import { formatCommissionDay } from "./commissions-format";
import { formatPromotionDate } from "./promotions-format";
import { formatSalonDateTime } from "./rebooking-log";
import { lastUsedText } from "./device-sessions-text";
import { recoveryCodesFile } from "./two-factor";
import {
  formatDateString,
  formatDateTimeString,
  formatShortDay,
} from "../app/dashboard/appointments/components/appointment-drawer.utils";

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

const ES = "es-ES";

console.log("\n=== which locale a salon writes dates in ===");
check("the default is Spain's", DEFAULT_LOCALE, ES);
check("nothing known: Spain", dateLocaleOf(null), ES);
check("Spanish salon in Spanish", dateLocaleOf({ country: "ES", language: "es" }), ES);
check("Spanish salon, no language", dateLocaleOf({ country: "ES" }), ES);
// Mexico has a pack (not open to sign-up): a salon set to it writes the Mexican way.
check("Mexican salon in Spanish", dateLocaleOf({ country: "MX", language: "es" }), "es-MX");
check("Mexican salon, lower-case country", dateLocaleOf({ country: "mx" }), "es-MX");
check("Mexico: the day the Mexican way", formatDateString("2026-03-17", "es-MX"), "martes, 17 de marzo de 2026");
check("a country without a pack: the default's", dateLocaleOf({ country: "ZZ", language: "es" }), ES);
check("lower-case country", dateLocaleOf({ country: "es", language: "es" }), ES);
const english = dateLocaleOf({ country: "ES", language: "en" });
check("Spanish salon in English: English with Spain's order, or British", ["en-ES", "en-GB"].includes(english), true);
check("never the US order", formatCommissionDay("2026-10-12", english), "12 Oct 2026");

console.log("\n=== Spain reads what it read before ===");
const day = "2026-03-17";
const instant = "2026-03-17T14:30:00Z";
// The old code, word for word.
const old = {
  formatDateString: new Date("2026-03-17T00:00:00").toLocaleDateString(ES, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }),
  formatShortDay: new Date("2026-03-17T00:00:00").toLocaleDateString(ES, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }),
  formatDateTimeString: new Date(instant).toLocaleString(ES, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }),
  formatPromotionDate: new Date(instant).toLocaleDateString(ES, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }),
  formatPercentChange: `${new Intl.NumberFormat(ES, { maximumFractionDigits: 1, signDisplay: "exceptZero" }).format(12.5)} %`,
};
for (const locale of [undefined, ES]) {
  const tag = locale ? "es-ES" : "no locale";
  check(`formatDateString (${tag})`, formatDateString(day, locale), old.formatDateString);
  check(`formatShortDay (${tag})`, formatShortDay(day, locale), old.formatShortDay);
  check(`formatDateTimeString (${tag})`, formatDateTimeString(instant, locale), old.formatDateTimeString);
  check(`formatPromotionDate (${tag})`, formatPromotionDate(instant, locale), old.formatPromotionDate);
  check(`formatPercentChange (${tag})`, formatPercentChange(12.5, locale), old.formatPercentChange);
}
check("formatPeriod", formatPeriod({ start: "2026-10-01", end: "2026-10-31" }), "1 oct – 31 oct 2026");
check("formatMonth", formatMonth("2026-10", { withYear: true }), "oct 2026");
check("formatMonthRange", formatMonthRange("2025-12", "2026-02"), "dic 2025 – feb 2026");
check("formatDay", formatDay("2026-10-12"), "12 oct");
check("formatCommissionDay", formatCommissionDay("2026-10-12"), "12 oct 2026");
check("formatClientDate", formatClientDate("1990-05-04"), "4 may 1990");
check("formatSalonDateTime", formatSalonDateTime(instant, "Europe/Madrid"), "17 mar 2026, 15:30");
check("lastUsedText", lastUsedText("2026-03-01T10:00:00Z", new Date(instant)), "1 mar");
check("recoveryCodesFile", recoveryCodesFile(["a"], new Date(instant)).includes("Generados el 17 de marzo de 2026."), true);

console.log("\n=== another salon reads its own ===");
check("Mexico: weekday and month", formatDateString(day, "es-MX"), "martes, 17 de marzo de 2026");
check("English: period", formatPeriod({ start: "2026-10-01", end: "2026-10-31" }, english), "1 Oct – 31 Oct 2026");
check("English: month range", formatMonthRange("2025-12", "2026-02", english), "Dec 2025 – Feb 2026");
check("English: day", formatDay("2026-10-12", { locale: english }), "12 Oct");
// ICU versions differ on the comma after the weekday.
check("English: weekday", /^Tuesday,? 17 March 2026$/.test(formatDateString(day, english)), true);
check("Mexico: percent", formatPercentChange(12.5, "es-MX"), "+12.5 %");

console.log("\n=== the panel hook ===");
const salonMoney = fs.readFileSync(path.join(__dirname, "salon-money.ts"), "utf8");
check("useSalonDateLocale is exported", /export function useSalonDateLocale\(\): string/.test(salonMoney), true);
check("it shares the money hook's one request", (salonMoney.match(/apiClient\.getTenant\(\)/g) ?? []).length, 1);
check("it reads the salon's language", salonMoney.includes("language: t.language"), true);

console.log("\n=== the spec runs with the others ===");
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
check("in the test script", pkg.scripts.test.includes("lib/date-format.spec.ts"), true);

console.log(`\nPass: ${passed}, Fail: ${failed}`);
if (failed > 0) process.exit(1);
