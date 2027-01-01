/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/panel-small-zones-texts.spec.ts
 *
 * Five smaller zones of the panel read their sentences from the catalogue
 * (messages/*.json): Copiloto (app/dashboard/copilot, under "copilot"),
 * Ayuda (app/dashboard/ayuda, under "helpCenter"), Equipo
 * (app/dashboard/professionals, under "professionals"), Compartir
 * (app/dashboard/compartir, under "sharePage") and Pagos
 * (app/dashboard/payments, under "payments"). A key that is missing shows as
 * the key itself on the screen, so this keeps the screens and the two
 * catalogues in step, and holds every Spanish sentence the move added to the
 * text the screens showed before it (panel-small-zones-texts.golden.json,
 * read from the code as it was).
 */
import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import golden from "./panel-small-zones-texts.golden.json";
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

// The parts of the catalogue these screens read.
const GROUPS = ["copilot.", "copilotMobile.", "helpCenter.", "professionals.", "sharePage.", "payments."];
const inGroups = (k: string) => GROUPS.some((g) => k.startsWith(g));
const esTexts = Object.fromEntries(Object.entries(esAll).filter(([k]) => inGroups(k)));
const enTexts = Object.fromEntries(Object.entries(enAll).filter(([k]) => inGroups(k)));

const root = path.join(__dirname, "..");
function pageFiles(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return pageFiles(rel);
    return /\.tsx?$/.test(entry.name) ? [rel] : [];
  });
}
const ZONES = [
  "app/dashboard/copilot",
  "app/dashboard/ayuda",
  "app/dashboard/professionals",
  "app/dashboard/compartir",
  "app/dashboard/payments",
];
const sources = ZONES.flatMap(pageFiles).map((file) => ({
  file,
  text: fs.readFileSync(path.join(root, file), "utf8"),
}));

console.log("\n=== the screens and the catalogue ===");
const used = new Set<string>();
for (const { text } of sources) {
  for (const m of text.matchAll(/\bt\(\s*["']([\w.]+)["']/g)) used.add(m[1]);
  // The keys a screen keeps in a list or picks with a condition.
  // (Not a storage key like localStorage's "copilot.briefing.dismissed".)
  for (const line of text.split("\n").filter((l) => !/localStorage/.test(l))) {
    for (const m of line.matchAll(/["']((?:copilot|helpCenter|professionals|sharePage|payments)\.[\w.]+)["']/g)) {
      used.add(m[1]);
    }
  }
}
// Built from a value: the month of the Copiloto usage page.
for (let m = 1; m <= 12; m++) used.add(`copilot.usage.months.m${String(m).padStart(2, "0")}`);
check("the screens ask for sentences", used.size > 300, true);
check("every sentence a screen asks for is in the Spanish catalogue", [...used].filter((k) => !(k in esAll)), []);
check("every sentence a screen asks for is in the English catalogue", [...used].filter((k) => !(k in enAll)), []);
check("English has the same sentences", Object.keys(enTexts).sort(), Object.keys(esTexts).sort());

console.log("\n=== the two languages say the same things ===");
const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const marks = (s: string) => [...s.matchAll(/<(\w+)>/g)].map((m) => m[1]).sort();
check(
  "the same values in both",
  Object.keys(esTexts).filter((k) => JSON.stringify(names(esTexts[k])) !== JSON.stringify(names(enTexts[k] ?? ""))),
  [],
);
check(
  "the same marked parts in both",
  Object.keys(esTexts).filter((k) => JSON.stringify(marks(esTexts[k])) !== JSON.stringify(marks(enTexts[k] ?? ""))),
  [],
);
check("no sentence is empty", Object.entries({ ...esTexts, ...enTexts }).filter(([, v]) => !v.trim()), []);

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
  "every value a sentence needs is given by the screen",
  sources.flatMap(({ file, text }) =>
    callsWithArgs(text)
      // A sentence with marks gets its values from <RichText params>.
      .filter(({ key }) => esAll[key] && marks(esAll[key]).length === 0)
      .filter(({ key, args }) => names(esAll[key]).some((n) => !new RegExp(`\\b${n}\\b`).test(args)))
      .map(({ key }) => `${file}: ${key}`),
  ),
  [],
);

console.log("\n=== the Spanish is what the screens said before ===");
// The sentences this move added. Everything under these keys is new.
const MOVED_PREFIXES = [
  "copilot.approval.",
  "copilot.briefing.",
  "copilot.feedback.",
  "copilot.usage.",
  "helpCenter.",
  "professionals.list.",
  "sharePage.",
  "payments.list.",
  "payments.wallet.",
];
const MOVED_KEYS = [
  "copilot.conversationFallback",
  "copilot.monthlyLimit",
  "professionals.scheduleProblems",
  "professionals.weeklySchedule",
  "professionals.editPage.deactivateNote",
  "professionals.editPage.scheduleHint",
  "professionals.editPage.noSchedule",
  "professionals.editPage.defineSchedule",
  "professionals.editPage.timeOff",
  "professionals.editPage.timeOffHint",
  "professionals.newForm.createError",
];
/** Written after the move: no screen said them before. */
const NEW_SINCE = ["copilot.approval.pendingAnnotate", "copilot.approval.doneAnnotate"];
const moved = Object.keys(esAll).filter(
  (k) => (MOVED_PREFIXES.some((p) => k.startsWith(p)) || MOVED_KEYS.includes(k)) && !NEW_SINCE.includes(k),
);
check("the move added sentences", moved.length > 150, true);
check("every listed sentence is in the catalogue", MOVED_KEYS.filter((k) => !(k in esAll)), []);

/**
 * Sentences that were more than one piece of text on the screen, joined so
 * a translation can order its words (a link, a plural or a value inside the
 * sentence), or that the golden list cannot see (a value of a `value=`
 * attribute, a word alone, a piece inside `.join()`). `pieces` are golden
 * texts; `before` is the whole sentence as it read, with ¤ for a value. The
 * sentence, its marks taken off, must read as `before`.
 */
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const JOINED: Record<string, { pieces: string[]; before: string }> = {
  "helpCenter.bugText": {
    pieces: [
      "Cuéntanoslo con el formulario de errores: llega directamente al equipo de KiraRoom. También puedes escribir a",
      "info@kiraroom.com",
    ],
    // ¤ is the address, info@kiraroom.com, given by the page.
    before:
      "Cuéntanoslo con el formulario de errores: llega directamente al equipo de KiraRoom. También puedes escribir a ¤.",
  },
  "helpCenter.missing": {
    pieces: ["Ese artículo no existe o ha cambiado de nombre. Búscalo en", "Ayuda"],
    before: "Ese artículo no existe o ha cambiado de nombre. Búscalo en Ayuda.",
  },
  "sharePage.ownDomain": {
    pieces: ["¿Quieres usar tu dominio?", "Configúralo aquí"],
    before: "¿Quieres usar tu dominio? Configúralo aquí.",
  },
  // One sentence per number: "cita pendiente" / "citas pendientes" went in the middle.
  "professionals.list.upcomingOne": {
    pieces: [
      "Tiene ¤ ¤ de hoy en adelante. No se cancelan ni se mueven solas: reasígnalas a otra persona del equipo.",
      "cita pendiente",
    ],
    before: "Tiene ¤ cita pendiente de hoy en adelante. No se cancelan ni se mueven solas: reasígnalas a otra persona del equipo.",
  },
  "professionals.list.upcomingMany": {
    pieces: [
      "Tiene ¤ ¤ de hoy en adelante. No se cancelan ni se mueven solas: reasígnalas a otra persona del equipo.",
      "citas pendientes",
    ],
    before: "Tiene ¤ citas pendientes de hoy en adelante. No se cancelan ni se mueven solas: reasígnalas a otra persona del equipo.",
  },
  // "hueco" / "huecos" was a word alone, the golden list leaves those out.
  "copilot.briefing.gapsOne": {
    pieces: ["¤ ¤ — el mayor, ¤¤–¤ (¤ min)"],
    before: "¤ hueco — el mayor, ¤¤–¤ (¤ min)",
  },
  "copilot.briefing.gapsMany": {
    pieces: ["¤ ¤ — el mayor, ¤¤–¤ (¤ min)"],
    before: "¤ huecos — el mayor, ¤¤–¤ (¤ min)",
  },
  // In a `value=` attribute, which the golden list skips.
  "copilot.briefing.agendaValue": { pieces: [], before: "¤ confirmadas, ¤ pendientes" },
  "copilot.usage.questionsOfCap": { pieces: [], before: "¤ de ¤" },
  // Inside `[…].filter(Boolean).join(" · ")`, which the golden list skips.
  "copilot.usage.lastUse": { pieces: [], before: "último uso ¤" },
  // The month names of the usage page, a list of single words.
  ...Object.fromEntries(
    MONTHS.map((m, i) => [`copilot.usage.months.m${String(i + 1).padStart(2, "0")}`, { pieces: [], before: m }]),
  ),
};

const goldenTexts = (golden as Array<{ text: string }>).map((g) => g.text);
/** The words of a text: marks taken off, a value (¤ or {name}) left out. */
const words = (s: string) =>
  s
    .replace(/<\/?\w+>/g, "")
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
check("the missing article's link to Ayuda", richSegments(esAll["helpCenter.missing"]), [
  { text: "Ese artículo no existe o ha cambiado de nombre. Búscalo en " },
  { tag: "a", text: "Ayuda" },
  { text: "." },
]);
check(
  "the support address, as it read before",
  richSegments(esAll["helpCenter.bugText"], { email: "info@kiraroom.com" }),
  [
    {
      text: "Cuéntanoslo con el formulario de errores: llega directamente al equipo de KiraRoom. También puedes escribir a ",
    },
    { tag: "a", text: "info@kiraroom.com" },
    { text: "." },
  ],
);
check("the own domain link", richSegments(esAll["sharePage.ownDomain"]), [
  { text: "¿Quieres usar tu dominio? " },
  { tag: "a", text: "Configúralo aquí" },
  { text: "." },
]);

console.log("\n=== the test script runs this spec ===");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
check(
  "npm test runs lib/panel-small-zones-texts.spec.ts",
  String(pkg.scripts.test).includes("lib/panel-small-zones-texts.spec.ts"),
  true,
);

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
