/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/dates-screens-appointments.spec.ts
 *
 * Citas, agenda y clientas write dates the salon's way (useSalonDateLocale,
 * or dateLocaleOf on public pages). This holds that:
 *  - the date-fns mapping gives Spanish for any es-*, British English for
 *    en-*, and Spanish otherwise; the agenda's day label reads as before in
 *    Spanish and without the Spanish "de" in English;
 *  - the helpers the screens call write, with a Spanish salon's locale, what
 *    they wrote before;
 *  - every screen of the batch asks for the salon's locale and passes it to
 *    each date call (read from the source: these are React screens, not
 *    loaded here), and no hand-typed "es-ES" or date-fns `es` is left.
 */
import * as fs from "fs";
import * as path from "path";
import { format } from "date-fns";
import { enGB, es } from "date-fns/locale";
import { dateFnsLocaleOf, weekdayDayMonthPattern } from "./date-fns-locale";
import { DEFAULT_LOCALE, dateLocaleOf } from "./date-format";
import { formatClientDate, formatClientDay } from "./client-form";
import { formatBookingDate } from "./public-booking";
import {
  formatDateString,
  formatDateTimeString,
  formatShortDay,
} from "../app/dashboard/appointments/components/appointment-drawer.utils";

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

console.log("date-fns locale of the salon's date locale");
check("es-ES → es", dateFnsLocaleOf("es-ES") === es, true);
check("es-MX → es", dateFnsLocaleOf("es-MX") === es, true);
check("es → es", dateFnsLocaleOf("es") === es, true);
check("en-GB → enGB", dateFnsLocaleOf("en-GB") === enGB, true);
check("en-ES → enGB", dateFnsLocaleOf("en-ES") === enGB, true);
check("EN-us → enGB", dateFnsLocaleOf("EN-us") === enGB, true);
check("fr-FR → es", dateFnsLocaleOf("fr-FR") === es, true);
check("empty → es", dateFnsLocaleOf("") === es, true);
check("null → es", dateFnsLocaleOf(null) === es, true);
check("default locale → es", dateFnsLocaleOf(DEFAULT_LOCALE) === es, true);
check("Spanish salon in English → enGB", dateFnsLocaleOf(dateLocaleOf({ country: "ES", language: "en" })) === enGB, true);

const monday = new Date(2026, 11, 14, 12);
check(
  "agenda day label, Spanish, as before",
  format(monday, weekdayDayMonthPattern(dateFnsLocaleOf("es-ES")), { locale: dateFnsLocaleOf("es-ES") }),
  format(monday, "EEEE d 'de' MMMM", { locale: es }),
);
check("agenda day label, Spanish", format(monday, weekdayDayMonthPattern(es), { locale: es }), "lunes 14 de diciembre");
check("agenda day label, English", format(monday, weekdayDayMonthPattern(enGB), { locale: enGB }), "Monday 14 December");
check("header month, English", format(monday, "MMMM yyyy", { locale: dateFnsLocaleOf("en-GB") }), "December 2026");

console.log("helpers: a Spanish salon reads what it read before");
const spain = dateLocaleOf({ country: "ES", language: "es" });
check("Spanish salon locale is es-ES", spain, "es-ES");
check("formatDateString", formatDateString("2026-12-14", spain), formatDateString("2026-12-14"));
check("formatShortDay", formatShortDay("2026-12-14", spain), formatShortDay("2026-12-14"));
check("formatDateTimeString", formatDateTimeString("2026-12-14T10:30:00Z", spain), formatDateTimeString("2026-12-14T10:30:00Z"));
check("formatClientDate", formatClientDate("2026-12-14", spain), formatClientDate("2026-12-14"));
check("formatClientDay", formatClientDay("1990-03-05", spain), formatClientDay("1990-03-05"));
check("formatBookingDate", formatBookingDate("2026-12-14", spain), formatBookingDate("2026-12-14"));
check("formatClientDay, English salon", formatClientDay("1990-03-05", "en-GB") !== formatClientDay("1990-03-05"), true);

console.log("the screens pass the salon's locale");
const root = path.join(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const code = (src: string) => src.replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");

/** The argument lists of every call to `name` in `src`. */
function callsOf(src: string, name: string): string[] {
  const out: string[] = [];
  // Methods (toLocaleDateString…) come after a dot; plain functions never do.
  const lead = name.startsWith("toLocale") ? "(?<=\\.)" : "(?<![\\w.])";
  const re = new RegExp(`${lead}${name}\\(`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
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
const HOOK = /const dateLocale = useSalonDateLocale\(\);/;
const DATE_FNS_HOOK = /const locale = dateFnsLocaleOf\(useSalonDateLocale\(\)\);/;

/** Screens and the date helpers each must call with the locale (`arg`). */
const screens: { file: string; hook: RegExp; arg: RegExp; helpers: string[] }[] = [
  { file: "app/dashboard/appointments/page.tsx", hook: HOOK, arg: /\bdateLocale\b/, helpers: ["formatShortDay", "toLocaleDateString"] },
  { file: "app/dashboard/appointments/[id]/page.tsx", hook: HOOK, arg: /\bdateLocale\b/, helpers: ["formatDateString", "formatDateTimeString"] },
  { file: `${DRAWER}/appointment-drawer.tsx`, hook: HOOK, arg: /\bdateLocale\b/, helpers: ["holdUntilLabel"] },
  { file: `${DRAWER}/cards/ScheduleCard.tsx`, hook: HOOK, arg: /\bdateLocale\b/, helpers: ["formatDateString"] },
  { file: `${DRAWER}/sections/ActivitySection.tsx`, hook: HOOK, arg: /\bdateLocale\b/, helpers: ["formatDateTimeString"] },
  { file: `${DRAWER}/sections/AppointmentSuggestionsSection.tsx`, hook: HOOK, arg: /\bdateLocale\b/, helpers: ["formatDateString"] },
  { file: `${DRAWER}/sections/EditModeActions.tsx`, hook: HOOK, arg: /\bdateLocale\b/, helpers: ["formatDateTimeString"] },
  { file: `${DRAWER}/sections/DateTimePickerSection.tsx`, hook: DATE_FNS_HOOK, arg: /./, helpers: [] },
  { file: "components/Calendar/AgendaView.tsx", hook: DATE_FNS_HOOK, arg: /\{ locale \}/, helpers: ["format"] },
  { file: "components/Calendar/CalendarHeader.tsx", hook: DATE_FNS_HOOK, arg: /\{ locale \}/, helpers: ["format"] },
  { file: "components/Calendar/MonthPicker.tsx", hook: DATE_FNS_HOOK, arg: /\{ locale \}/, helpers: ["format"] },
  {
    file: "app/dashboard/clients/[id]/page.tsx",
    hook: HOOK,
    arg: /\bdateLocale\b/,
    helpers: ["formatClientDate", "formatClientDay", "toLocaleDateString", "toLocaleString"],
  },
  { file: "app/dashboard/professionals/[id]/page.tsx", hook: HOOK, arg: /\bdateLocale\b/, helpers: ["toLocaleDateString"] },
  { file: "app/dashboard/layout.tsx", hook: HOOK, arg: /\bdateLocale\b/, helpers: ["toLocaleTimeString"] },
  { file: "components/loyalty/client-loyalty-card.tsx", hook: HOOK, arg: /\bdateLocale\b/, helpers: ["toLocaleDateString"] },
  { file: "components/marketing/client-marketing-card.tsx", hook: HOOK, arg: /\b(dateLocale|locale)\b/, helpers: ["toLocaleDateString", "describe"] },
  { file: "components/notifications/client-notices-card.tsx", hook: HOOK, arg: /\bdateLocale\b/, helpers: ["toLocaleDateString"] },
  {
    file: "app/public/cita/[token]/page.tsx",
    // The payload now says the salon's country (dates leftovers).
    hook: /const dateLocale = dateLocaleOf\(\{ country: info\.country \}\);/,
    arg: /\bdateLocale\b/,
    helpers: ["formatBookingDate", "toLocaleTimeString"],
  },
  {
    file: "app/sites/[salonName]/components/public-reviews.tsx",
    hook: /dateLocale = DEFAULT_LOCALE,/,
    arg: /\bdateLocale\b/,
    helpers: ["toLocaleDateString"],
  },
  {
    file: "app/sites/[salonName]/salon-booking-page.tsx",
    hook: /const dateLocale = dateLocaleOf\(\{ country: initialData\.address\?\.country, language: initialData\.language \}\);/,
    arg: /\bdateLocale\b/,
    helpers: ["formatBookingDate", "PublicReviewsSection"],
  },
  {
    file: "src/components/booking/BookingWidget.tsx",
    hook: /const dateLocale = dateLocaleOf\(\{ language \}\);/,
    arg: /\bdateLocale\b/,
    helpers: ["toLocaleDateString"],
  },
];

for (const { file, hook, arg, helpers } of screens) {
  const src = read(file);
  const body = code(src);
  check(`${file} gets the salon's locale`, hook.test(src), true);
  check(`${file}: no "es-ES" left`, /["']es-ES["']/.test(body), false);
  check(`${file}: no "en-US" left`, /["']en-US["']/.test(body), false);
  check(`${file}: no date-fns es`, /import \{ es \} from "date-fns\/locale"|locale: es\b|locale=\{es\}/.test(body), false);
  for (const helper of helpers) {
    const calls = helper === "PublicReviewsSection" ? [...body.matchAll(/<PublicReviewsSection([^>]*)\/>/g)].map((m) => m[1]) : callsOf(body, helper);
    check(`${file}: ${helper} is called`, calls.length > 0, true);
    check(`${file}: every ${helper} gets the locale`, calls.filter((args) => !arg.test(args)), []);
  }
}

check(
  "DateTimePickerSection: the day picker gets the locale",
  /locale=\{locale\}/.test(read(`${DRAWER}/sections/DateTimePickerSection.tsx`)),
  true,
);
check("MonthPicker: the calendar gets the locale", /locale=\{locale\}/.test(read("components/Calendar/MonthPicker.tsx")), true);
check(
  "AgendaView: the day label pattern follows the locale",
  /format\(date, weekdayDayMonthPattern\(locale\), \{ locale \}\)/.test(read("components/Calendar/AgendaView.tsx")),
  true,
);
check(
  "public cita page: its payload says the salon's country, no TODO left",
  /TODO\(dates\)/.test(read("app/public/cita/[token]/page.tsx")),
  false,
);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
