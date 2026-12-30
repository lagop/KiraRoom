/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/public-page-texts.spec.ts
 *
 * The pages a client opens from a link (cancel an appointment, leave the
 * wait list, unsubscribe, rate a visit) and the booking widget read their
 * sentences from the catalogue (messages/*.json, under "publicPages").
 * A key that is missing shows as the key itself on the page, so this keeps
 * the pages and the two catalogues in step.
 */
import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import { richSegments } from "./rich-text";
import { fillParams, publicPageText, translatorFor } from "./translate";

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

const esTexts = flatten((es as any).publicPages, "publicPages.");
const enTexts = flatten((en as any).publicPages, "publicPages.");

// The pages of this lot: everything under these folders but the salon's two
// legal pages, which keep their text (legal wording is its own job).
const root = path.join(__dirname, "..");
function pageFiles(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return pageFiles(rel);
    return /\.tsx?$/.test(entry.name) ? [rel] : [];
  });
}
const files = [...pageFiles("app/public"), ...pageFiles("app/embed"), ...pageFiles("app/sites"), "components/booking/unfinished-booking-notice.tsx", "components/booking/calendar-links.tsx", "components/booking/move-appointment.tsx"];
const sources = files.map((file) => ({ file, text: fs.readFileSync(path.join(root, file), "utf8") }));

console.log("\n=== the pages and the catalogue ===");
const used = new Set<string>();
for (const { text } of sources) {
  for (const m of text.matchAll(/\bt\(\s*"(publicPages\.[^"]+)"/g)) used.add(m[1]);
}
check("the pages ask for sentences", used.size > 100, true);
check("every sentence a page asks for is in the Spanish catalogue", [...used].filter((k) => !(k in esTexts)), []);
check("every sentence of the catalogue is used by a page", Object.keys(esTexts).filter((k) => !used.has(k)), []);
check("English has the same sentences", Object.keys(enTexts).sort(), Object.keys(esTexts).sort());

// A key put together at run time cannot be checked above: these pages name
// every key in full. (The salon's page uses t() with other parts of the
// catalogue, so only the files that read through publicPageText are held to it.)
const builtAtRunTime = sources
  .filter(({ text }) => text.includes("publicPageText as t"))
  .flatMap(({ file, text }) => [...text.matchAll(/\bt\(\s*(?!")([^\n]{0,40})/g)].map((m) => `${file}: t(${m[1]}`));
check("no key is built at run time", builtAtRunTime, []);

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
check(
  "every value a sentence needs is given by the page",
  sources.flatMap(({ file, text }) =>
    [...text.matchAll(/\bt\(\s*"(publicPages\.[^"]+)"\s*(,\s*\{[^}]*\})?/g)]
      // A sentence with marks gets its values from <RichText params>.
      .filter((m) => esTexts[m[1]] && marks(esTexts[m[1]]).length === 0)
      .filter((m) => names(esTexts[m[1]]).some((n) => !new RegExp(`\\b${n}\\b`).test(m[2] ?? "")))
      .map((m) => `${file}: ${m[1]}`),
  ),
  [],
);
check("no sentence is empty", Object.entries({ ...esTexts, ...enTexts }).filter(([, v]) => !v.trim()), []);

console.log("\n=== reading a sentence ===");
check("Spanish, whatever the visitor's panel language", publicPageText("publicPages.common.loading"), "Cargando…");
check("a value goes in", publicPageText("publicPages.widget.tabTitle", { salon: "Luna" }), "Reservar en Luna");
check("a missing sentence shows its key", translatorFor("es")("publicPages.nope"), "publicPages.nope");
check("a value not given stays as written", fillParams("Hola {name}", {}), "Hola {name}");

console.log("\n=== sentences with a marked part ===");
check("plain text is one piece", richSegments("Hola {name}", { name: "Ana" }), [{ text: "Hola Ana" }]);
check(
  "the wait-list sentence, as it read before",
  richSegments(esTexts["publicPages.waitList.askBody"], { salon: "Luna", service: "Corte" }),
  [
    { text: "Estás en la lista de espera de " },
    { tag: "b", text: "Luna" },
    { text: " para " },
    { tag: "b", text: "Corte" },
    { text: ". Si sales, no te avisaremos más cuando se libere un hueco." },
  ],
);
check(
  "the unsubscribe sentence, as it read before",
  richSegments(esTexts["publicPages.unsubscribe.askBody"], { salon: "Luna", email: "an•••@example.com" })
    .map((s) => s.text)
    .join(""),
  "Dejarás de recibir los emails de promociones, novedades y recordatorios para volver a reservar de Luna en an•••@example.com. Los avisos de tus citas seguirán llegando.",
);
check(
  "a link at the end keeps its words",
  richSegments(esTexts["publicPages.widget.dataUse"], { salon: "Luna" }).slice(-1),
  [{ tag: "a", text: "Política de privacidad" }],
);
check(
  "a salon named like a mark is shown as typed",
  richSegments("de <b>{salon}</b>.", { salon: "<a>x</a>" }),
  [{ text: "de " }, { tag: "b", text: "<a>x</a>" }, { text: "." }],
);

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
