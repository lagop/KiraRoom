/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/dates-screens-settings.spec.ts
 *
 * Ajustes (contabilidad, calendarios, cobros online, web, fiscal, WhatsApp,
 * widget, recordatorios) and the VERI*FACTU card and banner write dates the
 * salon's way: each screen asks useSalonDateLocale() and hands it to every
 * toLocale*String call and date helper. Read from the source, so a date added
 * later with a fixed "es-ES" fails here. Plus what the helpers write: Spanish
 * exactly as before, another salon in its own order.
 */
import * as fs from "fs";
import * as path from "path";
import { DEFAULT_LOCALE, dateLocaleOf } from "./date-format";
import { formatSalonDateTime } from "./rebooking-log";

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

/** Every toLocale*String / Intl.*Format call in `src`, with its first argument as written. */
function localeArgs(src: string): string[] {
  const out: string[] = [];
  const re = /(?:toLocale(?:Date|Time)?String|Intl\.(?:DateTimeFormat|NumberFormat))\(\s*([^,)]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) out.push(m[1].trim());
  return out;
}

/** screen → the locale-taking helper calls it must make, as written. */
const SCREENS: Record<string, string[]> = {
  "app/dashboard/settings/accounting/page.tsx": [],
  "app/dashboard/settings/calendar-feeds/page.tsx": [],
  "app/dashboard/settings/cobros-online/page.tsx": [],
  "app/dashboard/settings/domain/page.tsx": [],
  "app/dashboard/settings/domain/web-address-section.tsx": [
    "longDate(r.redirectsUntil, dateLocale)",
    "longDate(r.expiresAt, dateLocale)",
  ],
  "app/dashboard/settings/fiscal/page.tsx": [],
  "app/dashboard/settings/whatsapp/page.tsx": [
    "formatDateTime(conn.lastInboundAt, dateLocale)",
    "formatDateTime(receptionTest.at, dateLocale)",
  ],
  "app/dashboard/settings/widget/page.tsx": [],
  "app/dashboard/settings/rebooking/page.tsx": ["formatSalonDateTime(r.sentAt ?? r.scheduledAt, timeZone, dateLocale)"],
  "components/verifactu/verifactu-card.tsx": ["when(s.incidentSince, dateLocale)", "when(s.nextSendAt, dateLocale)"],
  "components/verifactu/verifactu-banner.tsx": [],
};

/** Module-level helpers that take the locale as a parameter. */
const LOCALE_PARAM_HELPERS = ["longDate", "formatDateTime", "when"];

console.log("\nscreens ask the salon's date locale");
for (const [file, helperCalls] of Object.entries(SCREENS)) {
  const src = read(file);
  check(`${file}: no "es-ES" left`, src.includes('"es-ES"'), false);
  check(`${file}: asks useSalonDateLocale()`, /const dateLocale = useSalonDateLocale\(\);/.test(src), true);
  const args = localeArgs(src);
  check(
    `${file}: every toLocale*String takes dateLocale or a locale parameter`,
    args.filter((a) => a !== "dateLocale" && a !== "locale"),
    [],
  );
  if (helperCalls.length === 0) check(`${file}: formats at least one date`, args.length > 0, true);
  for (const call of helperCalls) check(`${file}: ${call}`, src.includes(call), true);
  for (const helper of LOCALE_PARAM_HELPERS) {
    const def = new RegExp(`(?:function ${helper}\\(|const ${helper} = \\()([^)]*)\\)`).exec(src);
    if (def) check(`${file}: ${helper}() takes the locale`, /\blocale: string\b/.test(def[1]), true);
  }
}

console.log("\nwhat the helpers write");
check("Spain's default locale is es-ES", DEFAULT_LOCALE, "es-ES");
check("a Spanish salon in Spanish dates in es-ES", dateLocaleOf({ country: "ES", language: "es" }), "es-ES");
const iso = "2026-03-05T15:30:00Z";
check(
  "formatSalonDateTime: Spanish exactly as before",
  formatSalonDateTime(iso, "Europe/Madrid", dateLocaleOf({ country: "ES", language: "es" })),
  formatSalonDateTime(iso, "Europe/Madrid"),
);
const mx = dateLocaleOf({ country: "MX", language: "es" });
check(
  "formatSalonDateTime: a Mexican salon in its own locale",
  formatSalonDateTime(iso, "America/Mexico_City", mx),
  new Intl.DateTimeFormat(mx, {
    timeZone: "America/Mexico_City",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso)),
);
const sameEs = (d: string) =>
  new Date(d).toLocaleString(dateLocaleOf({ country: "ES", language: "es" }), { dateStyle: "short", timeStyle: "short" }) ===
  new Date(d).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" });
check("short date and time: Spanish exactly as before", sameEs(iso), true);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
