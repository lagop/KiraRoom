/**
 * Hand-rolled Node test runner, matching the style of the other frontend
 * specs. Run via:
 *
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/i18n-followups.spec.ts
 *
 * The small fixes after the three catalogue batches (#393-#401):
 *
 *  - the last helpers that wrote Spanish whatever the salon's language
 *    (upgradeHeadline, the agenda's time-off labels) read the catalogue,
 *    and keep their Spanish word for word;
 *  - components whose helpers already took a translator now pass theirs;
 *  - "Esas horas, cada día del periodo." moves to the catalogue (the accent
 *    spec no longer refuses "periodo": the RAE accepts both spellings);
 *  - the demo booking widget and the appointment's service timeline asked
 *    for keys that were never in the catalogue, so they showed the key.
 */

import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import { translatorFor } from "./translate";
import { upgradeHeadline } from "./plan-context";
import { agendaAbsences, timeOffBands } from "../components/Calendar/day-grid";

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

function flatten(node: unknown, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (value && typeof value === "object") Object.assign(out, flatten(value, `${prefix}${key}.`));
    else out[`${prefix}${key}`] = String(value);
  }
  return out;
}
const esAll = flatten(es);
const enAll = flatten(en);
const read = (file: string) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

console.log("=== moved sentences read as they did ===");
// The old text, as the code had it (¤ for a value).
const MOVED: Record<string, string> = {
  "planContext.trialHeadline": "Disponible durante tu prueba Pro",
  "planContext.planHeadline": "Disponible en el plan ¤",
  "calendarTimeOff.pending": "Pendiente · ¤",
  "calendarTimeOff.absence": "Ausencia",
  "timeOff.manager.eachDayHours": "Esas horas, cada día del periodo.",
};
const asItRead = (s: string) => s.replace(/\{\w+\}/g, "¤");
for (const [key, before] of Object.entries(MOVED)) check(key, asItRead(esAll[key] ?? ""), before);

console.log("\n=== new sentences (the screens showed the key before) ===");
const NEW = [
  "appointments.service_timeline",
  "appointments.drag_to_reorder_click_to_edit",
  "appointments.serial",
];
const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
for (const key of [...Object.keys(MOVED), ...NEW]) {
  check(`${key} in es and en, same values`, [key in esAll, key in enAll, names(enAll[key] ?? "")], [true, true, names(esAll[key] ?? "")]);
}

console.log("\n=== the helpers keep their Spanish, and follow the salon ===");
const enT = translatorFor("en");
check("Spanish by default (trial)", upgradeHeadline("Pro", true, "pro"), "Disponible durante tu prueba Pro");
check("Spanish by default (plan)", upgradeHeadline("Empresa", false, "empresa"), "Disponible en el plan Empresa");
check("English when asked", upgradeHeadline("Empresa", false, "empresa", enT), "Available on the Empresa plan");
const block = {
  id: "b1",
  professionalId: "ana",
  kind: "vacation",
  status: "pending",
  startDate: "2026-12-14",
  endDate: "2026-12-14",
  startTime: null,
  endTime: null,
  note: null,
} as any;
const range = { startHour: 9, endHour: 20 };
check("pending band, Spanish by default", timeOffBands("2026-12-14", "ana", [block], range)[0]?.label, "Pendiente · Vacaciones");
check("pending band in English", timeOffBands("2026-12-14", "ana", [block], range, enT)[0]?.label, "Pending · Holiday");
check("agenda line in English", agendaAbsences("2026-12-14", "ana", [block], enT)[0]?.label, "Holiday");

console.log("\n=== the components pass their translator ===");
const PASSES: Array<[string, RegExp]> = [
  ["src/components/billing/ReadOnlyBanner.tsx", /readOnlyNotice\([^;]*, t\);/],
  ["src/components/billing/UpgradeCTA.tsx", /upgradeHeadline\([^)]*, t\)/],
  ["src/components/billing/TrialGraceBanner.tsx", /\}, t\);/],
  ["src/components/team/panel-access.tsx", /passwordProblem\(password, confirm, t\)/],
  ["src/components/auth/change-password-form.tsx", /passwordProblem\(next, confirm, t\)/],
  ["components/professionals/WeeklyScheduleEditor.tsx", /scheduleProblems\(value, t\)/],
  ["components/clients/client-merge-dialog.tsx", /mergePreviewRows\(kept, removed, t\)/],
  ["components/Calendar/ProfessionalColumn.tsx", /timeOffBands\(.*hours, t\)/],
  ["components/Calendar/AgendaView.tsx", /agendaAbsences\([^)]*, t\)/],
  ["app/imprimir/qr/page.tsx", /printHeadline\(label, t\)/],
];
for (const [file, re] of PASSES) check(file, re.test(read(file)), true);
check("no Spanish left in TimeOffManager's hours note", read("components/time-off/TimeOffManager.tsx").includes("cada día del periodo"), false);
check(
  "the service timeline has no English words of its own",
  /<span>(Serial|Parallel)<\/span>|"Parallel"|>\s*(Save|Cancel)\s*</.test(read("components/Calendar/ServiceTimeline.tsx")),
  false,
);

console.log("\n=== the demo booking widget asks only for sentences that exist ===");
const widget = read("src/components/booking/BookingWidget.tsx");
const asked = [...widget.matchAll(/\bt\(\s*"([\w.]+)"/g)].map((m) => m[1]);
check("every key in es", asked.filter((k) => !(k in esAll)), []);
check("every key in en", asked.filter((k) => !(k in enAll)), []);
check("no t.name", widget.includes("{t.name}"), false);

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
