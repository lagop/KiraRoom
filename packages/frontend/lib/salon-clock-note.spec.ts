/**
 * Hand-rolled Node test runner, matching the style of the other frontend
 * specs. Run via:
 *
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/salon-clock-note.spec.ts
 *
 * "Hora de Canarias" by the hours of a booking, only for whoever has their
 * device on another time; and what the panel says after passing a visit to
 * another professional.
 */

import * as fs from "fs";
import * as path from "path";
import { salonClockNoteKey, zoneOffsetMinutes } from "./salon-clock-note";
import { clientNoticeKey, peopleChanged, peopleOf } from "./professional-change";
import { sendAllCountText } from "./email-campaigns";

let fail = 0;
let pass = 0;
function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) pass += 1;
  else fail += 1;
  console.log(ok ? `  ✓ ${label}` : `  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`);
}

const at = (zone: string) => (instant: Date) => zoneOffsetMinutes(instant, zone)!;
const madrid = at("Europe/Madrid");
const canary = at("Atlantic/Canary");

check("Madrid in winter and in summer", [madrid(new Date("2027-01-10T12:00:00Z")), madrid(new Date("2027-07-10T12:00:00Z"))], [60, 120]);
check("a zone the browser does not know", zoneOffsetMinutes(new Date(), "Mars/Base"), null);
check("a phone in Madrid, a salon in the Canaries", salonClockNoteKey("Atlantic/Canary", "2027-01-10", madrid), "bookingPublic.salon_clock.canary");
check("a phone in the Canaries: nothing to say", salonClockNoteKey("Atlantic/Canary", "2027-01-10", canary), null);
check("a phone in London keeps the same time: nothing", salonClockNoteKey("Atlantic/Canary", "2027-07-10", at("Europe/London")), null);
check("a phone in the Canaries, a salon in Madrid", salonClockNoteKey("Europe/Madrid", "2027-01-10", canary), "bookingPublic.salon_clock.mainland");
check("any other salon", salonClockNoteKey("America/Mexico_City", "2027-01-10", madrid), "bookingPublic.salon_clock.other");
check("no zone or no day yet", [salonClockNoteKey(null, "2027-01-10", madrid), salonClockNoteKey("Atlantic/Canary", "", madrid)], [null, null]);

const one = peopleOf({ professional: { id: "ana" }, services: [] });
check("the same person", peopleChanged(one, { professional: { id: "ana" }, services: [] }), false);
check("somebody else", peopleChanged(one, { professional: { id: "eva" }, services: [] }), true);
const visit = (id: string) => ({ professional: { id: "ana" }, services: [{ id: "r1", professional: { id } }] });
check("one of its services goes to somebody else", peopleChanged(peopleOf(visit("ana")), visit("eva")), true);
check("what the panel says of the notice", [clientNoticeKey({ sent: true, channel: "email" }), clientNoticeKey({ sent: false, channel: null })].every((k) => typeof k === "string" && k !== ""), true);

check("how many will get a campaign", [sendAllCountText(null), sendAllCountText(0), sendAllCountText(1), sendAllCountText(1234)], [
  "Contando cuántas la recibirán…",
  "Ahora mismo no puede recibirla ninguna clienta.",
  "La recibirá 1 clienta.",
  "La recibirán 1.234 clientas.",
]);

const ROOT = path.resolve(__dirname, "..");
const at2 = (o: any, k: string) => k.split(".").reduce((x, p) => x?.[p], o);
for (const lang of ["es", "en"]) {
  const texts = JSON.parse(fs.readFileSync(path.join(ROOT, `messages/${lang}.json`), "utf8"));
  const keys = [
    "bookingPublic.salon_clock.canary",
    "bookingPublic.salon_clock.mainland",
    "bookingPublic.salon_clock.other",
    ...["one", "many", "stays", "when", "with"].map((k) => `clients.delete_upcoming.${k}`),
    ...["button", "help", "amount", "note", "save", "failed", "title"].map((k) => `pos.cash_session.correction_${k}`),
    "pos.cash_session.corrected_to",
    clientNoticeKey({ sent: true, channel: "email" }),
    clientNoticeKey({ sent: true, channel: "sms" }),
    clientNoticeKey({ sent: false, channel: null }),
  ];
  check(`${lang}.json has the texts`, keys.filter((k) => typeof at2(texts, String(k)) !== "string"), []);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
