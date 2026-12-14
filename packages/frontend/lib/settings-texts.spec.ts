/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/settings-texts.spec.ts
 *
 * The Ajustes screens (app/dashboard/settings/**) read their sentences from
 * the catalogue (messages/*.json): mostly under "settings", the online
 * payments summary under "onlinePayments", WhatsApp under
 * "whatsappSettings", the web address under "webAddress" and the fiscal
 * page under "invoices.fiscalSettings". A key that is missing shows as the
 * key itself on the screen, so this keeps the screens and the two
 * catalogues in step, and holds every Spanish sentence the move added to
 * the text the screens showed before it (settings-texts.golden.json, read
 * from the code as it was).
 */
import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import golden from "./settings-texts.golden.json";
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
const GROUPS = ["settings.", "onlinePayments.", "whatsappSettings.", "webAddress.", "invoices.fiscalSettings."];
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
const sources = pageFiles("app/dashboard/settings").map((file) => ({
  file,
  text: fs.readFileSync(path.join(root, file), "utf8"),
}));

console.log("\n=== the screens and the catalogue ===");
const used = new Set<string>();
for (const { text } of sources) {
  for (const m of text.matchAll(/\bt\(\s*"([\w.]+)"/g)) used.add(m[1]);
  // The main page's fields and links name their sentences in a table.
  for (const m of text.matchAll(/\b(?:labelKey|descriptionKey|placeholderKey|textKey):\s*"([\w.]+)"/g)) used.add(m[1]);
}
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
  "settings.domain.",
  "settings.calendarFeeds.",
  "settings.closures.",
  "settings.security.",
  "settings.widget.",
  "settings.fields.",
  "settings.tabLinks.",
  "onlinePayments.summary_",
];
const MOVED_KEYS = [
  "settings.tabEmpty",
  "settings.salon.logoFormat",
  "settings.salon.logoTooBig",
  "settings.salon.logoNotSquare",
  "settings.salon.logoTooSmall",
  "settings.salon.fileUnreadable",
  "settings.salon.noLogo",
  "settings.salon.changeImage",
  "settings.salon.uploadImage",
  "settings.salon.logoHint",
  "settings.salon.coverFormat",
  "settings.salon.coverTooBig",
  "settings.salon.noCover",
  "invoices.fiscalSettings.certFileUnreadable",
];
const moved = Object.keys(esAll).filter((k) => MOVED_PREFIXES.some((p) => k.startsWith(p)) || MOVED_KEYS.includes(k));
check("the move added sentences", moved.length > 150, true);
check("every listed sentence is in the catalogue", MOVED_KEYS.filter((k) => !(k in esAll)), []);

/**
 * Sentences that were more than one piece of text on the screen, joined so
 * a translation can order its words (a link or a value inside the sentence),
 * or that the golden list cannot see (a placeholder that reads like a name).
 * `pieces` are golden texts; `before` is the whole sentence as it read, with
 * ¤ for a value. The sentence, its marks taken off, must read as `before`.
 */
const JOINED: Record<string, { pieces: string[]; before: string }> = {
  "settings.tabLinks.salon": {
    pieces: ["El logo, la descripción y la dirección completa del salón se editan en", "Datos del salón"],
    before: "El logo, la descripción y la dirección completa del salón se editan en Datos del salón.",
  },
  "settings.tabLinks.whatsapp": {
    pieces: [
      "Los mensajes de confirmación y recordatorio de cita los envía KiraRoom; los de WhatsApp, con sus plantillas aprobadas por Meta, se gestionan en",
      "WhatsApp Business",
    ],
    before:
      "Los mensajes de confirmación y recordatorio de cita los envía KiraRoom; los de WhatsApp, con sus plantillas aprobadas por Meta, se gestionan en WhatsApp Business.",
  },
  "settings.tabLinks.channels": {
    pieces: ["WhatsApp, Instagram, Facebook y Telegram se conectan en", "Canales"],
    before: "WhatsApp, Instagram, Facebook y Telegram se conectan en Canales.",
  },
  "settings.tabLinks.conversations": {
    pieces: ["Lo que han hablado tus clientas con la recepcionista está en", "Conversaciones"],
    before: "Lo que han hablado tus clientas con la recepcionista está en Conversaciones.",
  },
  "settings.tabLinks.security": {
    pieces: ["La verificación en dos pasos de tu cuenta está en", "Seguridad"],
    before: "La verificación en dos pasos de tu cuenta está en Seguridad.",
  },
  "settings.widget.intro": {
    pieces: [
      "Pega este código en tu web para que tus clientas reserven sin salir de ella. Para Instagram o WhatsApp usa el enlace de tu página de reservas, en",
      "Comparte tu página",
    ],
    before:
      "Pega este código en tu web para que tus clientas reserven sin salir de ella. Para Instagram o WhatsApp usa el enlace de tu página de reservas, en Comparte tu página.",
  },
  "settings.domain.txtHelp": {
    pieces: [
      "El TXT demuestra que el dominio es tuyo. Si tu proveedor pide el nombre sin el dominio, escribe solo la primera parte (por ejemplo",
    ],
    before:
      "El TXT demuestra que el dominio es tuyo. Si tu proveedor pide el nombre sin el dominio, escribe solo la primera parte (por ejemplo ¤).",
  },
  "settings.domain.aRecordHelp": {
    pieces: [
      "Si usas el dominio sin «www» (misalon.com) y tu proveedor no permite CNAME ahí, crea en su lugar un registro A hacia",
    ],
    before:
      "Si usas el dominio sin «www» (misalon.com) y tu proveedor no permite CNAME ahí, crea en su lugar un registro A hacia ¤.",
  },
  "settings.domain.recommended": {
    pieces: ["Recomendado: un subdominio como", ". Si cambias de dominio tendrás que volver a crear los registros."],
    before:
      "Recomendado: un subdominio como reservas.misalon.com o www.misalon.com. Si cambias de dominio tendrás que volver a crear los registros.",
  },
  "settings.salon.logoHint": {
    pieces: ["Recomendado:", "px, cuadrado, ≤ 500 KB. PNG, JPG, WebP o SVG."],
    before: "Recomendado: ¤×¤ px, cuadrado, ≤ 500 KB. PNG, JPG, WebP o SVG.",
  },
  "onlinePayments.summary_title": { pieces: ["Últimos", "días"], before: "Últimos ¤ días" },
  // One sentence for "2 horas" … "48 horas", the number as a value.
  "settings.fields.minCancelHours.hours": { pieces: ["2 horas", "6 horas", "12 horas", "24 horas", "48 horas"], before: "¤ horas" },
  // Placeholders the golden list reads as names: these were the old texts.
  "settings.fields.instagram.placeholder": { pieces: [], before: "@tusalon" },
  "settings.fields.facebook.placeholder": { pieces: [], before: "tusalon" },
  "settings.domain.placeholder": { pieces: [], before: "reservas.misalon.com" },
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
    .filter(([k, j]) => {
      const read = asItRead(esAll[k] ?? "");
      // Marked parts may hold the value itself (the example domains).
      const ok = read === j.before || words(esAll[k] ?? "") === words(j.before);
      // Each piece is in it (a number that became a value reads as ¤).
      const whole = j.pieces.every((p) => j.before.includes(p.replace(/^\d+ /, "¤ ")));
      return !ok || !whole;
    })
    .map(([k]) => `${k}: ${esAll[k]}`),
  [],
);
check("every joined sentence is a moved one", Object.keys(JOINED).filter((k) => !moved.includes(k)), []);

console.log("\n=== sentences with a marked part ===");
check(
  "a link at the end of a tab's note keeps its words",
  richSegments(esAll["settings.tabLinks.salon"]),
  [
    { text: "El logo, la descripción y la dirección completa del salón se editan en " },
    { tag: "a", text: "Datos del salón" },
    { text: "." },
  ],
);
check(
  "the A record help, as it read before",
  richSegments(esAll["settings.domain.aRecordHelp"], { ips: "1.2.3.4, 5.6.7.8" }),
  [
    { text: "Si usas el dominio sin «www» (misalon.com) y tu proveedor no permite CNAME ahí, crea en su lugar un registro A hacia " },
    { tag: "code", text: "1.2.3.4, 5.6.7.8" },
    { text: "." },
  ],
);

console.log("\n=== the test script runs this spec ===");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
check("npm test runs lib/settings-texts.spec.ts", String(pkg.scripts.test).includes("lib/settings-texts.spec.ts"), true);

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
