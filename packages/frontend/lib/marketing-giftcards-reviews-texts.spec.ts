/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/marketing-giftcards-reviews-texts.spec.ts
 *
 * The WhatsApp campaigns screen (app/dashboard/marketing/whatsapp), the gift
 * cards screen (app/dashboard/gift-cards) and the reviews screen
 * (app/dashboard/reviews) read their sentences from the catalogue
 * (messages/*.json, under "marketingScreen", "giftCards" and "reviews"). A
 * key that is missing shows as the key itself on the screen, so this keeps
 * the screens and the two catalogues in step, and checks that every Spanish
 * sentence the move added is word for word one the screens showed before
 * (lib/marketing-giftcards-reviews-texts.golden.json, made by
 * scripts/golden-texts.js before the move).
 */
import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import golden from "./marketing-giftcards-reviews-texts.golden.json";
import { richSegments } from "./rich-text";
import { fillParams } from "./translate";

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
// The three groups are new with this move: every sentence in them moved.
const GROUPS = ["marketingScreen", "giftCards", "reviews"];
const inGroups = (all: Record<string, string>) =>
  Object.fromEntries(Object.entries(all).filter(([k]) => GROUPS.some((g) => k.startsWith(`${g}.`))));
const esTexts = inGroups(esAll);
const enTexts = inGroups(enAll);
// Written after the move: "Reactivar" on a switched-off card (28 December 2026).
const ADDED_LATER = ["giftCards.reactivate", "giftCards.reactivated"];
const moved = Object.keys(esTexts).filter((k) => !ADDED_LATER.includes(k));

const root = path.join(__dirname, "..");
const files = [
  "app/dashboard/marketing/whatsapp/page.tsx",
  "app/dashboard/gift-cards/page.tsx",
  "app/dashboard/reviews/page.tsx",
];
const sources = files.map((file) => ({ file, text: fs.readFileSync(path.join(root, file), "utf8") }));

console.log("\n=== the screens and the catalogue ===");
// Every catalogue key written in full in the screens, in t("…") or in a table
// of keys (the WhatsApp audiences, the review statuses).
const used = new Set<string>();
for (const { text } of sources) {
  for (const m of text.matchAll(/["`]((?:marketingScreen|giftCards|reviews|common)\.[\w.]+)["`]/g)) used.add(m[1]);
}
const built = sources.flatMap(({ file, text }) =>
  [...text.matchAll(/`(?:marketingScreen|giftCards|reviews|common)\.[^`]*\$\{[^`]*`/g)].map((m) => `${file}: ${m[0]}`),
);
check("no key is built at run time", built, []);
check("the screens ask for sentences", used.size > 170, true);
check("every sentence a screen asks for is in the Spanish catalogue", [...used].filter((k) => !(k in esAll)), []);
check("every sentence a screen asks for is in the English catalogue", [...used].filter((k) => !(k in enAll)), []);
check("every moved sentence is used by a screen", moved.filter((k) => !used.has(k)), []);
check("English has the same sentences", Object.keys(enTexts).sort(), Object.keys(esTexts).sort());
for (const g of GROUPS) {
  check(`each screen keeps to its own group (${g})`, moved.some((k) => k.startsWith(`${g}.`)), true);
}

console.log("\n=== the two languages say the same things ===");
// {{nombre}} is the WhatsApp template's own variable, written as such in both.
const names = (s: string) => [...s.replace(/\{\{\w+\}\}/g, "").matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const templateVars = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
const marks = (s: string) => [...s.matchAll(/<(\w+)>/g)].map((m) => m[1]).sort();
for (const [what, of] of [["values", names], ["template variables", templateVars], ["marked parts", marks]] as const) {
  check(
    `the same ${what} in both`,
    Object.keys(esTexts).filter((k) => JSON.stringify(of(esTexts[k])) !== JSON.stringify(of(enTexts[k] ?? ""))),
    [],
  );
}
check(
  "every value a moved sentence needs is given by the screen",
  sources.flatMap(({ file, text }) =>
    [...text.matchAll(/\bt\(\s*(?:[^"()]*\?\s*)?"((?:marketingScreen|giftCards|reviews)\.[^"]+)"(?:\s*:\s*"((?:marketingScreen|giftCards|reviews)\.[^"]+)")?\s*(,\s*\{[^}]*\}?)?/g)]
      .flatMap((m) => [m[1], m[2]].filter(Boolean).map((key) => ({ key, args: m[3] ?? "" })))
      .filter(({ key }) => esAll[key])
      .filter(({ key, args }) => names(esAll[key]).some((n) => !new RegExp(`\\b${n}\\b`).test(args)))
      .map(({ key }) => `${file}: ${key}`),
  ),
  [],
);
check("no sentence is empty", Object.entries({ ...esTexts, ...enTexts }).filter(([, v]) => !v.trim()), []);

console.log("\n=== the Spanish did not change ===");
// A sentence and a golden text compare with what is put in at run time as
// "¤" ({name} in the catalogue, ${…} or {…} in the code before) and any
// mark as <>…</>.
const norm = (s: string) =>
  s
    .replace(/\{\{(\w+)\}\}/g, "\u0001$1\u0002")
    .replace(/\{\w+\}/g, "¤")
    .replace(/<\/\w+>/g, "</>")
    .replace(/<\w+>/g, "<>")
    .replace(/\u0001(\w+)\u0002/g, "{{$1}}")
    .replace(/\s+/g, " ")
    .trim();
const goldenTexts = new Set<string>();
for (const g of golden as Array<{ text: string }>) {
  goldenTexts.add(norm(g.text));
  // A text with values in it may have moved as its pieces: "Insertar" +
  // {{nombre}} before, the submit button after its spinner.
  for (const piece of g.text.split("¤")) if (piece.trim()) goldenTexts.add(norm(piece));
}
// Sentences that read as one text before only once the screen had put
// pieces together: `parts` are the golden texts it was made of, `before`
// what the screen showed, `params` the same values for the sentence now
// (any mark shown as its plain text).
const EXCEPTIONS: Record<string, { parts: string[]; before: string; params: Record<string, unknown> }> = {
  // "Para enviar campañas, … en" + <Link>Ajustes → WhatsApp</Link> + ".": one sentence with a link now.
  "marketingScreen.whatsapp.connect_first": {
    parts: ["Para enviar campañas, conecta antes el WhatsApp de tu salón en", "Ajustes → WhatsApp"],
    before: "Para enviar campañas, conecta antes el WhatsApp de tu salón en Ajustes → WhatsApp.",
    params: {},
  },
  // {total} {total === 1 ? "tarjeta regalo" : "tarjetas regalo"}
  "giftCards.count_one": { parts: ["tarjeta regalo"], before: "1 tarjeta regalo", params: { count: 1 } },
  "giftCards.count_other": { parts: ["tarjetas regalo"], before: "3 tarjetas regalo", params: { count: 3 } },
  // Tienes {n} {n === 1 ? "reseña rechazada" : "reseñas rechazadas"} antes de que…
  "reviews.legacy_one": {
    parts: ["Tienes ¤ ¤ antes de que hubiera motivos. Revísalas: apruébalas o elige el motivo por el que no se publican.", "reseña rechazada"],
    before: "Tienes 1 reseña rechazada antes de que hubiera motivos. Revísalas: apruébalas o elige el motivo por el que no se publican.",
    params: { count: 1 },
  },
  "reviews.legacy_other": {
    parts: ["Tienes ¤ ¤ antes de que hubiera motivos. Revísalas: apruébalas o elige el motivo por el que no se publican.", "reseñas rechazadas"],
    before: "Tienes 2 reseñas rechazadas antes de que hubiera motivos. Revísalas: apruébalas o elige el motivo por el que no se publican.",
    params: { count: 2 },
  },
  // `${n} valoraci${n === 1 ? "ón" : "ones"}, sin contar las rechazadas`
  "reviews.ratings_one": {
    parts: ["¤ valoraci¤, sin contar las rechazadas", "ón"],
    before: "1 valoración, sin contar las rechazadas",
    params: { count: 1 },
  },
  "reviews.ratings_other": {
    parts: ["¤ valoraci¤, sin contar las rechazadas"],
    before: "4 valoraciones, sin contar las rechazadas",
    params: { count: 4 },
  },
};
// The money slots a sentence gained when its fixed "€" became the salon's
// currency (money lot), filled as a Spanish salon sees them: the text is the
// one the screen showed before.
const SPAIN_MONEY: Record<string, Record<string, string>> = {
  "giftCards.min_amount": {
    amount: "1 €"
  },
  "giftCards.amount_label": {
    currency: "€"
  },
  "giftCards.apply_amount_label": {
    currency: "€"
  }
};
const inSpain = (k: string, s: string) =>
  Object.entries(SPAIN_MONEY[k] ?? {}).reduce((t, [n, v]) => t.split(`{${n}}`).join(v), s);
check(
  "every moved Spanish sentence is a text the screens showed before",
  moved.filter((k) => !goldenTexts.has(norm(inSpain(k, esAll[k]))) && !EXCEPTIONS[k]),
  [],
);
const goldenRaw = new Set((golden as Array<{ text: string }>).map((g) => g.text));
const plain = (s: string) => s.replace(/<\/?\w+>/g, "");
for (const [key, { parts, before, params }] of Object.entries(EXCEPTIONS)) {
  check(
    `${key}, as it read before`,
    [parts.filter((p) => !goldenRaw.has(p)), plain(fillParams(esAll[key], params))],
    [[], before],
  );
}
check("the golden list has the three screens", [...new Set((golden as Array<{ file: string }>).map((g) => g.file))], files);

console.log("\n=== sentences put together on the screen ===");
const S = (k: string, p: Record<string, unknown> = {}) => fillParams(esAll[k], p);
check(
  "the audience line, as it read before",
  richSegments(esAll["marketingScreen.whatsapp.audience_now"], { eligible: 12, withoutConsent: 3, withoutPhone: 1 }),
  [
    { text: "Ahora mismo la recibirían " },
    { tag: "b", text: "12" },
    { text: " clientes. 3 más no han aceptado promociones por WhatsApp y 1 no tienen teléfono." },
  ],
);
check(
  "the resume dialog, as it read before",
  [
    S("marketingScreen.whatsapp.confirm_resume_description", { pending: " (5)" }),
    S("marketingScreen.whatsapp.confirm_resume_description", { pending: "" }),
  ],
  [
    "Se enviará a los clientes que faltan (5). Comprueba antes que has resuelto el motivo de la pausa; si sigue igual, la campaña volverá a pausarse.",
    "Se enviará a los clientes que faltan. Comprueba antes que has resuelto el motivo de la pausa; si sigue igual, la campaña volverá a pausarse.",
  ],
);
check(
  "the WhatsApp name variable stays as written",
  [S("marketingScreen.whatsapp.insert_name"), S("marketingScreen.whatsapp.char_count", { count: 40, max: 550 })],
  ["Insertar {{nombre}}", "40 / 550 caracteres. {{nombre}} se cambia por el nombre de cada cliente."],
);
check(
  "a gift card's balance, as it read before",
  richSegments(esAll["giftCards.balance_of"], { amount: "20,00 €", initial: "50,00 €" }),
  [{ tag: "b", text: "20,00 €" }, { text: " de 50,00 €" }],
);
check(
  "how a review was asked for, as it read before",
  `12/12/2026, 10:00:00 ${S("reviews.requested_by", { source: "WhatsApp" })}`,
  "12/12/2026, 10:00:00 · pedida por WhatsApp",
);

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
