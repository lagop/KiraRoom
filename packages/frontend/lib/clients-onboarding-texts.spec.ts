/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/clients-onboarding-texts.spec.ts
 *
 * Two zones of the panel read their sentences from the catalogue
 * (messages/*.json): Clientas (app/dashboard/clients/**, the list, the
 * client file and the importer) under "clients", and the first-steps
 * wizard pieces (app/dashboard/_components/**) under "onboarding". A key
 * that is missing shows as the key itself on the screen, so this keeps the
 * screens and the two catalogues in step, and holds every Spanish sentence
 * the move added to the text the screens showed before it
 * (clients-texts.golden.json and onboarding-texts.golden.json, read from
 * the code as it was).
 */
import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import clientsGolden from "./clients-texts.golden.json";
import onboardingGolden from "./onboarding-texts.golden.json";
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
const GROUPS = ["clients.", "onboarding."];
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
const sources = [...pageFiles("app/dashboard/clients"), ...pageFiles("app/dashboard/_components")].map((file) => ({
  file,
  text: fs.readFileSync(path.join(root, file), "utf8"),
}));

console.log("\n=== the screens and the catalogue ===");
const used = new Set<string>();
for (const { text } of sources) {
  for (const m of text.matchAll(/\bt\(\s*"([\w.]+)"/g)) used.add(m[1]);
  // Tables (import kinds, steps, badges, document types) name their sentences as keys.
  for (const m of text.matchAll(/"((?:clients|onboarding|common)\.[\w.]+)"/g)) used.add(m[1]);
}
check("the screens ask for sentences", used.size > 200, true);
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
  for (const m of text.matchAll(/\bt\(\s*"([\w.]+)"/g)) {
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
      .filter(({ key }) => esAll[key] && marks(esAll[key]).length === 0)
      .filter(({ key, args }) => names(esAll[key]).some((n) => !new RegExp(`\\b${n}\\b`).test(args)))
      .map(({ key }) => `${file}: ${key}`),
  ),
  [],
);

console.log("\n=== the Spanish is what the screens said before ===");
// The sentences this move added. Everything under these keys is new.
const MOVED_PREFIXES = [
  "clients.import.",
  "clients.taxIdTypes.",
  "onboarding.wizard.",
  "onboarding.logo.",
  "onboarding.backToWizard.",
  "onboarding.completion.",
  "onboarding.testBooking.",
];
const MOVED_KEYS = ["clients.marketingRefusalFailed", "clients.marketingRefusalFailedHint"];
const moved = Object.keys(esAll).filter((k) => MOVED_PREFIXES.some((p) => k.startsWith(p)) || MOVED_KEYS.includes(k));
check("the move added sentences", moved.length > 180, true);
check("every listed sentence is in the catalogue", MOVED_KEYS.filter((k) => !(k in esAll)), []);

const EXPORT_HINT =
  "Si vienes de otro programa, exporta tus ¤ a CSV o Excel (.xlsx) y súbelo tal cual (del Excel leemos la primera hoja). Si empiezas de cero, usa la plantilla.";
/**
 * Sentences that were more than one piece of text on the screen, joined so
 * a translation can order its words. `pieces` are golden texts; `before` is
 * the whole sentence as it read. The sentence, its marks taken off, must
 * read as `before`.
 */
const JOINED: Record<string, { pieces: string[]; before: string }> = {
  // One sentence per kind: the noun put in the middle was a separate text
  // ("clientas" and "servicios" are single words the golden list skips).
  "clients.import.clients.exportHint": {
    pieces: [EXPORT_HINT],
    before: EXPORT_HINT.replace("¤", "clientas"),
  },
  "clients.import.services.exportHint": {
    pieces: [EXPORT_HINT],
    before: EXPORT_HINT.replace("¤", "servicios"),
  },
  "clients.import.appointments.exportHint": {
    pieces: [EXPORT_HINT, "citas pendientes (la agenda)"],
    before: EXPORT_HINT.replace("¤", "citas pendientes (la agenda)"),
  },
  // The link inside the sentence is a marked part.
  "onboarding.wizard.noServicesYet": {
    pieces: [
      "Aún no hay servicios creados. Añade al menos uno en",
      "/dashboard/services",
      "antes de continuar, o el profesional no podrá recibir reservas.",
    ],
    before:
      "Aún no hay servicios creados. Añade al menos uno en /dashboard/services antes de continuar, o el profesional no podrá recibir reservas.",
  },
};

const goldenTexts = [...clientsGolden, ...onboardingGolden].map((g: { text: string }) => g.text);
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

// The money slots a sentence gained when its fixed "€" became the salon's
// currency (money lot), filled as a Spanish salon sees them: the text is the
// one the screen showed before.
const SPAIN_MONEY: Record<string, Record<string, string>> = {
  "clients.import.services.columns": {
    example: "25,50 €"
  }
};
const inSpain = (k: string, s: string) =>
  Object.entries(SPAIN_MONEY[k] ?? {}).reduce((t, [n, v]) => t.split(`{${n}}`).join(v), s);
check(
  "every moved sentence is word for word a text of the screens",
  moved.filter((k) => !JOINED[k] && !goldenWords.has(words(inSpain(k, esAll[k])))).map((k) => `${k}: ${esAll[k]}`),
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
check("the services link keeps its words", richSegments(esAll["onboarding.wizard.noServicesYet"]), [
  { text: "Aún no hay servicios creados. Añade al menos uno en " },
  { tag: "a", text: "/dashboard/services" },
  { text: " antes de continuar, o el profesional no podrá recibir reservas." },
]);

console.log("\n=== the screens keep no Spanish of their own ===");
// What is left in code on purpose: the CSV templates and file names the
// importer hands out (their column names are what the server reads) and
// the ?tipo= values of its address.
const LEFT = /Nombre,Apellidos|Servicio,Duración|Fecha,Hora,Cliente|María|Pedro|Corte mujer|Manicura|plantilla\.csv|filas-con-errores|importacion|clientes|servicios|citas/;
check(
  "no Spanish sentence left in a screen",
  sources.flatMap(({ file, text }) =>
    text
      .split("\n")
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(({ line }) => /^\s*(\/\/|\*|\/\*)/.test(line) === false)
      .filter(({ line }) => /"[^"]*[áéíóúñ¿¡][^"]*"|`[^`]*[áéíóúñ¿¡][^`]*`|>\s*[A-ZÁÉÍÓÚ¿¡][a-záéíóúñ]+ [a-záéíóúñ]/.test(line))
      .filter(({ line }) => !LEFT.test(line))
      .map(({ line, n }) => `${file}:${n}: ${line.trim()}`),
  ),
  [],
);

console.log("\n=== the test script runs this spec ===");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
check(
  "npm test runs lib/clients-onboarding-texts.spec.ts",
  String(pkg.scripts.test).includes("lib/clients-onboarding-texts.spec.ts"),
  true,
);

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
