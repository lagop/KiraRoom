/**
 * The trial's days left on the salon's calendar, and the header chip
 * ("Prueba: quedan N días" / "Prueba: último día").
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/trial-countdown.spec.ts
 */
import * as fs from "fs";
import * as path from "path";
import {
  dayInTimeZone,
  trialChip,
  trialChipKey,
  trialDaysLeftInZone,
  type TrialChipInput,
} from "./trial-countdown";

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

const at = (iso: string) => new Date(iso);

console.log("days left, on the salon's calendar");
// Signed up 9 Dec 2026 at 10:00 Madrid (09:00Z): the trial ends 23 Dec at 10:00.
const signup = at("2026-12-09T09:00:00.000Z");
const trialEnd = "2026-12-23T09:00:00.000Z";
check("14 on the signup day", trialDaysLeftInZone(trialEnd, signup, "Europe/Madrid") === 14);
check("13 the next morning", trialDaysLeftInZone(trialEnd, at("2026-12-10T07:00:00.000Z"), "Europe/Madrid") === 13);
check(
  "1 the day before, at any hour",
  trialDaysLeftInZone(trialEnd, at("2026-12-22T22:30:00.000Z"), "Europe/Madrid") === 1 &&
    trialDaysLeftInZone(trialEnd, at("2026-12-21T23:30:00.000Z"), "Europe/Madrid") === 1,
);
check("0 (the last day) on the day it ends", trialDaysLeftInZone(trialEnd, at("2026-12-22T23:30:00.000Z"), "Europe/Madrid") === 0);
check("null once it has ended", trialDaysLeftInZone(trialEnd, at("2026-12-23T09:00:00.000Z"), "Europe/Madrid") === null);
check("null with no end date", trialDaysLeftInZone(null, signup, "Europe/Madrid") === null);
check("null with a broken end date", trialDaysLeftInZone("not a date", signup, "Europe/Madrid") === null);

// 23:30 UTC on 22 Dec: already the 23rd in Madrid, still the 22nd in the Canaries.
const lateEvening = at("2026-12-22T23:30:00.000Z");
check("Madrid: the 23rd, the last day", trialDaysLeftInZone(trialEnd, lateEvening, "Europe/Madrid") === 0);
check("Canaries: still the 22nd, 1 day left", trialDaysLeftInZone(trialEnd, lateEvening, "Atlantic/Canary") === 1);
check("Mexico City: 22nd evening, 1 day left", trialDaysLeftInZone(trialEnd, lateEvening, "America/Mexico_City") === 1);

// A trial ending exactly at the salon's midnight ends with the day before.
const midnightEnd = "2026-12-22T23:00:00.000Z"; // 23 Dec 00:00 Madrid
check(
  "ending at 00:00: the day before is the last day",
  trialDaysLeftInZone(midnightEnd, at("2026-12-22T12:00:00.000Z"), "Europe/Madrid") === 0,
);

check("no time zone: Madrid", trialDaysLeftInZone(trialEnd, lateEvening, null) === 0);
check("a broken time zone: Madrid", dayInTimeZone(lateEvening.getTime(), "Mars/Olympus") === "2026-12-23");
check(
  "across the October clock change",
  trialDaysLeftInZone("2026-10-30T10:00:00.000Z", at("2026-10-20T10:00:00.000Z"), "Europe/Madrid") === 10,
);

console.log("the chip");
const base: TrialChipInput = {
  role: "owner",
  confirmed: true,
  subscriptionStatus: "trialing",
  inTrial: true,
  trialEnd,
  subscribed: false,
  timezone: "Europe/Madrid",
  now: signup,
};
const chip = trialChip(base);
check("owner: 14 days, neutral, a link to Facturación", chip?.days === 14 && chip.tone === "neutral" && chip.link === true, chip);
const admin = trialChip({ ...base, role: "admin" });
check("admin: shown, but not a link (Facturación is the owner's)", admin?.days === 14 && admin.link === false, admin);
check("staff: hidden", trialChip({ ...base, role: "staff" }) === null);
check("role not read yet: hidden", trialChip({ ...base, role: undefined }) === null);
check("before the server confirms: hidden", trialChip({ ...base, confirmed: false }) === null);
check("not trialing: hidden", trialChip({ ...base, subscriptionStatus: "active" }) === null);
check("trial over: hidden", trialChip({ ...base, inTrial: false }) === null);
check("a plan already chosen: hidden", trialChip({ ...base, subscribed: true }) === null);
check("4 days: neutral", trialChip({ ...base, now: at("2026-12-19T09:00:00.000Z") })?.tone === "neutral");
check("3 days: amber", trialChip({ ...base, now: at("2026-12-20T09:00:00.000Z") })?.tone === "amber");
const last = trialChip({ ...base, now: at("2026-12-23T08:00:00.000Z") });
check("last day: 0 and amber", last?.days === 0 && last.tone === "amber", last);

console.log("text");
check("0 → último día", trialChipKey(0) === "trialChip.lastDay");
check("1 → queda 1 día", trialChipKey(1) === "trialChip.oneDay");
check("5 → quedan N días", trialChipKey(5) === "trialChip.days");
for (const lang of ["es", "en"]) {
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, `../messages/${lang}.json`), "utf8"));
  const c = m.trialChip ?? {};
  check(
    `${lang}: chip texts`,
    ["lastDay", "oneDay", "days", "title"].every((k) => typeof c[k] === "string") && c.days.includes("{days}"),
  );
}
const es = JSON.parse(fs.readFileSync(path.join(__dirname, "../messages/es.json"), "utf8"));
check("es: «Prueba: último día»", es.trialChip?.lastDay === "Prueba: último día");
check("es: «Prueba: quedan {days} días»", es.trialChip?.days === "Prueba: quedan {days} días");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
