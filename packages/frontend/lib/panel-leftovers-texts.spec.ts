/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/panel-leftovers-texts.spec.ts
 *
 * The last screens of the salon panel and the shared components they use
 * read their sentences from the catalogue (messages/*.json): the bug report,
 * the sidebar's footer, time off (requests, my time off, the manager), the
 * "Más ajustes" page, the appointments drawer's online payment notes,
 * promotions' toasts, billing for a non-owner, the tax model cards, the
 * client file's cards (GDPR, merge, promotions, notices, loyalty), the
 * calendar (closures, moving a visit, outside hours), the salon hours and
 * the weekly schedule editor, the contact email notice, and single texts
 * (import button, QR code, drawer close). A key that is missing shows as the
 * key itself on the screen, so this keeps the screens and the two catalogues
 * in step, and holds every Spanish sentence the move added to the text the
 * screens showed before it (panel-leftovers-texts.golden.json, read from the
 * code as it was).
 */
import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import golden from "./panel-leftovers-texts.golden.json";
import { richSegments } from "./rich-text";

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
    if (typeof value === "string") out[prefix + key] = value;
    else Object.assign(out, flatten(value, `${prefix}${key}.`));
  }
  return out;
}

const esAll = flatten(es);
const enAll = flatten(en);

// The sentences this move added: everything under these keys is new.
const MOVED_PREFIXES = [
  "dashboard.bugReport.",
  "dashboard.taxIdBadge.",
  "timeOff.requests.",
  "timeOff.mine.",
  "timeOff.manager.",
  "onboarding.hub.",
  "onboarding.contactEmail.",
  "promotions.feedback.",
  "billing.ownerOnly.",
  "appointments.onlinePayment.",
  "appointments.calendarView.drag.",
  "appointments.calendarView.moveDialog.",
  "appointments.calendarView.outsideHours.",
  "accounting.taxModels.",
  "clients.gdpr.",
  "clients.merge.",
  "clients.marketing.",
  "clients.marketingRefusal.",
  "clients.notices.",
  "settings.canaryTimezone.",
  "settings.salonHours.",
  "professionals.weeklyEditor.",
  "loyalty.clientCard.",
];
const MOVED_KEYS = [
  "dashboard.bookingQrAria",
  "nav.pendingCount",
  "nav.help",
  "nav.bugReport",
  "timeOff.tryAgain",
  "timeOff.loading",
  "timeOff.loadFailed",
  "appointments.serviceOption",
  "appointments.calendarView.closedWithNote",
  "appointments.calendarView.closed",
  "appointments.calendarView.closedWeekday",
  "appointments.calendarView.pendingTimeOff",
];
const isMoved = (k: string) => MOVED_PREFIXES.some((p) => k.startsWith(p)) || MOVED_KEYS.includes(k);
const esMoved = Object.fromEntries(Object.entries(esAll).filter(([k]) => isMoved(k)));
const enMoved = Object.fromEntries(Object.entries(enAll).filter(([k]) => isMoved(k)));
const moved = Object.keys(esMoved);

const root = path.join(__dirname, "..");
// The golden list was read from these files; they are the ones that changed.
const FILES = [...new Set((golden as Array<{ file: string }>).map((g) => g.file))];
const sources = FILES.map((file) => ({ file, text: fs.readFileSync(path.join(root, file), "utf8") }));

// The top-level groups these files read, to find keys kept in lists.
const GROUPS = ["dashboard", "nav", "timeOff", "onboarding", "promotions", "billing", "appointments", "accounting", "clients", "settings", "professionals", "loyalty", "common"];

console.log("\n=== the screens and the catalogue ===");
check("the zone has files", FILES.length > 30, true);
const used = new Set<string>();
for (const { text } of sources) {
  for (const m of text.matchAll(/\bt\(\s*["']([\w.]+)["']/g)) used.add(m[1]);
  // The keys a screen keeps in a list or picks with a condition.
  for (const m of text.matchAll(new RegExp(`["']((?:${GROUPS.join("|")})\\.[\\w.]+)["']`, "g"))) used.add(m[1]);
}
check("the screens ask for sentences", used.size > 300, true);
// Asked for by ServiceTimeline before this move and never in the catalogue
// (the screen shows the key): not a text of this move, left for a fix.
const KNOWN_MISSING = ["appointments.service_timeline", "appointments.drag_to_reorder_click_to_edit"];
const asked = [...used].filter((k) => !KNOWN_MISSING.includes(k));
check("every sentence a screen asks for is in the Spanish catalogue", asked.filter((k) => !(k in esAll)), []);
check("every sentence a screen asks for is in the English catalogue", asked.filter((k) => !(k in enAll)), []);
check("the known missing keys are still missing", KNOWN_MISSING.filter((k) => k in esAll), []);
check("English has the same moved sentences", Object.keys(enMoved).sort(), Object.keys(esMoved).sort());
check("every moved sentence is used by a screen", moved.filter((k) => !used.has(k)), []);

console.log("\n=== the two languages say the same things ===");
const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const marks = (s: string) => [...s.matchAll(/<(\w+)>/g)].map((m) => m[1]).sort();
check(
  "the same values in both",
  moved.filter((k) => JSON.stringify(names(esMoved[k])) !== JSON.stringify(names(enMoved[k] ?? ""))),
  [],
);
check(
  "the same marked parts in both",
  moved.filter((k) => JSON.stringify(marks(esMoved[k])) !== JSON.stringify(marks(enMoved[k] ?? ""))),
  [],
);
check("no sentence is empty", Object.entries({ ...esMoved, ...enMoved }).filter(([, v]) => !v.trim()), []);

/** The argument list of each t("key", …) call, up to its closing bracket. */
function callsWithArgs(text: string): Array<{ key: string; args: string }> {
  const out: Array<{ key: string; args: string }> = [];
  for (const m of text.matchAll(/\bt\(\s*["']([\w.]+)["']/g)) {
    let depth = 1;
    let i = (m.index ?? 0) + m[0].length;
    const from = i;
    for (; i < text.length && depth > 0; i++) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")") depth--;
    }
    out.push({ key: m[1], args: text.slice(from, i - 1) });
  }
  return out;
}
check(
  "every value a moved sentence needs is given by the screen",
  sources.flatMap(({ file, text }) =>
    callsWithArgs(text)
      // A sentence with marks gets its values from <RichText params>.
      .filter(({ key }) => isMoved(key) && esAll[key] && marks(esAll[key]).length === 0)
      .filter(({ key, args }) => names(esAll[key]).some((n) => !new RegExp(`\\b${n}\\b`).test(args)))
      .map(({ key }) => `${file}: ${key}`),
  ),
  [],
);

console.log("\n=== the Spanish is what the screens said before ===");
check("the move added sentences", moved.length > 280, true);
check("every listed sentence is in the catalogue", MOVED_KEYS.filter((k) => !(k in esAll)), []);

/**
 * Sentences that were more than one piece of text on the screen, joined so
 * a translation can order its words (a value or a word chosen by a
 * condition inside the sentence), or that the golden list cannot see (a word
 * alone). `pieces` are golden texts; `before` is the whole sentence as it
 * read, with ¤ for a value. The sentence, its marks taken off, must read as
 * `before`.
 */
const JOINED: Record<string, { pieces: string[]; before: string }> = {
  // "la cita que coincide" / "las N citas que coinciden" went in the middle.
  "timeOff.manager.clashesOne": {
    pieces: ["Recuerda mover o avisar a ¤.", "la cita que coincide"],
    before: "Recuerda mover o avisar a la cita que coincide.",
  },
  "timeOff.manager.clashesMany": {
    pieces: ["Recuerda mover o avisar a ¤.", "las ¤ citas que coinciden"],
    before: "Recuerda mover o avisar a las ¤ citas que coinciden.",
  },
  // The word the aria-label "Editar {what} del {dates}" puts in; a word alone.
  "timeOff.manager.whatClosure": { pieces: [], before: "cierre" },
  "timeOff.manager.whatAbsence": { pieces: ["ausencia"], before: "ausencia" },
  // "Motivo" / "Nota del responsable", then ": " and the note.
  "timeOff.manager.decisionReason": { pieces: ["Motivo"], before: "Motivo: ¤" },
  "timeOff.manager.decisionNote": { pieces: ["Nota del responsable"], before: "Nota del responsable: ¤" },
  // "Eliminar ${what} del ${dates}", one sentence per word.
  "timeOff.manager.deleteClosureAria": { pieces: ["Eliminar ¤ del ¤"], before: "Eliminar cierre del ¤" },
  "timeOff.manager.deleteAbsenceAria": { pieces: ["Eliminar ¤ del ¤"], before: "Eliminar ausencia del ¤" },
  // The hold time went in the middle of the sentence, or nothing.
  "appointments.onlinePayment.awaiting": {
    pieces: ["Esperando el pago online de la clienta¤. Se confirma sola al pagar; si no paga, el hueco se libera."],
    before: "Esperando el pago online de la clienta. Se confirma sola al pagar; si no paga, el hueco se libera.",
  },
  "appointments.onlinePayment.awaitingHeld": {
    pieces: [
      "Esperando el pago online de la clienta¤. Se confirma sola al pagar; si no paga, el hueco se libera.",
      "(hueco guardado hasta las ¤)",
    ],
    before:
      "Esperando el pago online de la clienta (hueco guardado hasta las ¤). Se confirma sola al pagar; si no paga, el hueco se libera.",
  },
  // "Salón cerrado — nota" or "Salón cerrado", then the rest of the sentence.
  "appointments.calendarView.closedWithNote": {
    pieces: ["Salón cerrado — ¤", "¤. No se ofrecen citas online ni por la recepcionista."],
    before: "Salón cerrado — ¤. No se ofrecen citas online ni por la recepcionista.",
  },
  "appointments.calendarView.closed": {
    pieces: ["Salón cerrado", "¤. No se ofrecen citas online ni por la recepcionista."],
    before: "Salón cerrado. No se ofrecen citas online ni por la recepcionista.",
  },
  // "Solo {el servicio |el corte }de Ana".
  "appointments.calendarView.moveDialog.onlyNamed": { pieces: ["Solo ¤de ¤", "el ¤"], before: "Solo el ¤ de ¤" },
  "appointments.calendarView.moveDialog.onlyService": {
    pieces: ["Solo ¤de ¤", "el servicio"],
    before: "Solo el servicio de ¤",
  },
  // "email · teléfono · N citas · bloqueada": the count and the status words.
  "clients.merge.appointments": { pieces: ["¤ · ¤ citas¤"], before: "¤ citas" },
  "clients.merge.statusBlocked": { pieces: [], before: "bloqueada" },
  "clients.merge.statusInactive": { pieces: [], before: "desactivada" },
  // Inside a setTimeout callback, which the golden list skips.
  "clients.merge.searchFailed": { pieces: [], before: "No se ha podido buscar" },
  // "Lo pidió" / "Dejó de quererlo", then " el fecha" and where.
  "clients.notices.askedOn": { pieces: ["Lo pidió", "el ¤"], before: "Lo pidió el ¤¤" },
  "clients.notices.stoppedOn": { pieces: ["Dejó de quererlo", "el ¤"], before: "Dejó de quererlo el ¤¤" },
  // The switch's aria-label, "${día}: ${trabaja|libre|abierto|cerrado}".
  "professionals.weeklyEditor.professional.on": { pieces: [], before: "¤: trabaja" },
  "professionals.weeklyEditor.professional.off": { pieces: [], before: "¤: libre" },
  "professionals.weeklyEditor.salon.on": { pieces: [], before: "¤: abierto" },
  "professionals.weeklyEditor.salon.off": { pieces: [], before: "¤: cerrado" },
};

const goldenTexts = (golden as Array<{ text: string }>).map((g) => g.text);
/** The words of a text: marks taken off, a value (¤ or {name}) left out. */
const words = (s: string) =>
  s
    .replace(/<\/?\w*>/g, "")
    .replace(/\{\w+\}|¤/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const goldenWords = new Set(goldenTexts.map(words));
const asItRead = (s: string) =>
  s
    .replace(/<\/?\w+>/g, "")
    .replace(/\{\w+\}/g, "¤")
    .replace(/\s+/g, " ")
    .trim();

check(
  "every moved sentence is word for word a text of the screens",
  moved.filter((k) => !JOINED[k] && !goldenWords.has(words(esAll[k]))).map((k) => `${k}: ${esAll[k]}`),
  [],
);
check(
  "every joined sentence is made of texts of the screens",
  Object.entries(JOINED).flatMap(([k, j]) => j.pieces.filter((p) => !goldenTexts.includes(p)).map((p) => `${k}: ${p}`)),
  [],
);
check(
  "every joined sentence reads as it did",
  Object.entries(JOINED)
    .filter(([k, j]) => asItRead(esAll[k] ?? "") !== j.before)
    .map(([k]) => `${k}: ${esAll[k]}`),
  [],
);
check("every joined sentence is a moved one", Object.keys(JOINED).filter((k) => !moved.includes(k)), []);

console.log("\n=== sentences with a marked part ===");
check("the bug report's acknowledgement", richSegments(esAll["dashboard.bugReport.ackTo"], { email: "ana@salon.es" }), [
  { text: "Te llegará un acuse a " },
  { tag: "b", text: "ana@salon.es" },
  { text: "." },
]);
check("the tracking id", richSegments(esAll["dashboard.bugReport.trackingId"], { id: "1a2b3c4d" }), [
  { text: "Identificador de seguimiento: " },
  { tag: "b", text: "1a2b3c4d" },
]);
check("what anonymising erases starts in bold", richSegments(esAll["clients.gdpr.erased"])[0], {
  tag: "b",
  text: "Se borran",
});
check("the points in bold", richSegments(esAll["loyalty.clientCard.points"], { points: 120 }), [
  { tag: "b", text: "120" },
  { text: " puntos" },
]);

console.log("\n=== the test script runs this spec ===");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
check(
  "npm test runs lib/panel-leftovers-texts.spec.ts",
  String(pkg.scripts.test).includes("lib/panel-leftovers-texts.spec.ts"),
  true,
);

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
