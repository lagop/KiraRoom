/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/shared-pieces-texts.spec.ts
 *
 * The shared pieces of the panel (src/components, src/hooks) and the loose
 * pages (app/accept-invite, app/components, app/login, the root layout,
 * app/imprimir and app/example-booking) read their sentences from the
 * catalogue (messages/*.json). A key that is missing shows as the key itself
 * on the screen, so this keeps the screens and the two catalogues in step,
 * and holds every Spanish sentence the move added to the text the screens
 * showed before it (shared-pieces-texts.golden.json, read from the code as
 * it was).
 */
import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import golden from "./shared-pieces-texts.golden.json";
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

// The parts of the catalogue this move added: new groups, and new keys in
// the groups the login page and the trial banners already read.
const NEW_GROUPS = [
  "acceptInvite",
  "bookingAlerts",
  "bookingDemo",
  "changePassword",
  "confirmDialog",
  "cookieBanner",
  "deleteSalon",
  "panelAccess",
  "printQr",
  "readOnlyBanner",
  "refundDialog",
  "rootMeta",
  "twoFactor",
  "upgradeCta",
  "useBooking",
];
const MOVED_PREFIXES = [...NEW_GROUPS.map((g) => `${g}.`), "trialBanner.pro."];
const MOVED_KEYS = ["login.footerPrivacy", "login.footerTerms", "login.footerLegal"];
const isMoved = (k: string) => MOVED_PREFIXES.some((p) => k.startsWith(p)) || MOVED_KEYS.includes(k);
const esTexts = Object.fromEntries(Object.entries(esAll).filter(([k]) => isMoved(k)));
const enTexts = Object.fromEntries(Object.entries(enAll).filter(([k]) => isMoved(k)));

const root = path.join(__dirname, "..");
function pageFiles(dir: string): string[] {
  const full = path.join(root, dir);
  if (fs.statSync(full).isFile()) return [dir];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return pageFiles(rel);
    return /\.tsx?$/.test(entry.name) && !/\.spec\./.test(entry.name) ? [rel] : [];
  });
}
const ZONES = [
  "src/components",
  "src/hooks",
  "app/accept-invite",
  "app/components",
  "app/login",
  "app/layout.tsx",
  "app/imprimir",
  "app/example-booking",
];
const sources = ZONES.flatMap(pageFiles).map((file) => ({
  file,
  text: fs.readFileSync(path.join(root, file), "utf8"),
}));

console.log("\n=== the screens and the catalogue ===");
const used = new Set<string>();
const groupKey = new RegExp(`["']((?:${NEW_GROUPS.join("|")}|trialBanner|login)\\.[\\w.]+)["']`, "g");
for (const { text } of sources) {
  for (const m of text.matchAll(/\bt\(\s*["']([\w.]+)["']/g)) used.add(m[1]);
  // The keys a screen keeps in a list or picks with a condition.
  for (const m of text.matchAll(groupKey)) used.add(m[1]);
}
// The demo booking widget used to ask for keys that were never in the
// catalogue; it now reads the public booking page's sentences, so every
// key a screen asks for must exist.
const missingEs = [...used].filter((k) => !(k in esAll));
const missingEn = [...used].filter((k) => !(k in enAll));
check("the screens ask for sentences", used.size > 250, true);
check("every sentence a screen asks for is in the Spanish catalogue", missingEs, []);
check("every sentence a screen asks for is in the English catalogue", missingEn, []);
check("English has the same sentences", Object.keys(enTexts).sort(), Object.keys(esTexts).sort());
check("every moved sentence is used by a screen", Object.keys(esTexts).filter((k) => !used.has(k)), []);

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
// Sentences with marks, and those picked with a condition, get their values
// from <RichText params> or the call around the condition.
const VALUES_ELSEWHERE = ["refundDialog.summary", "refundDialog.rectifyVisit", "refundDialog.rectifySale"];
check(
  "every value a sentence needs is given by the screen",
  sources.flatMap(({ file, text }) =>
    callsWithArgs(text)
      .filter(({ key }) => esAll[key] && marks(esAll[key]).length === 0 && !VALUES_ELSEWHERE.includes(key))
      .filter(({ key, args }) => names(esAll[key]).some((n) => !new RegExp(`\\b${n}\\b`).test(args)))
      .map(({ key }) => `${file}: ${key}`),
  ),
  [],
);

console.log("\n=== the Spanish is what the screens said before ===");
/** Written after the move: no screen said them before. */
const NEW_SINCE = ["upgradeCta.features.copilot_voice"];
const moved = Object.keys(esTexts).filter((k) => !NEW_SINCE.includes(k));
check("the move added sentences", moved.length > 250, true);
check("every listed sentence is in the catalogue", MOVED_KEYS.filter((k) => !(k in esAll)), []);

/**
 * Sentences that were more than one piece of text on the screen, joined so
 * a translation can order its words (a link, a plural or a value inside the
 * sentence), or that the golden list cannot see (a word alone). `pieces` are
 * golden texts; `before` is the whole sentence as it read, with ¤ for a
 * value. The sentence, its marks taken off, must read as `before`.
 */
const SPECIALTIES = ["cuts:cortes", "colour:color", "manicureSpecialty:manicura", "pedicure:pedicura", "facialSpecialty:facial", "massages:masajes"];
const JOINED: Record<string, { pieces: string[]; before: string }> = {
  // The trial banner's call to action ran on into the next sentence.
  "trialBanner.pro.keepData": {
    pieces: ["Elige un plan para no perder nada", "¤ y mantén tus datos sin cambios."],
    before: "Elige un plan para no perder nada y mantén tus datos sin cambios.",
  },
  "trialBanner.pro.urgentKeepData": {
    pieces: ["Quedan menos de 2 días – elige un plan", "¤ y mantén tus datos sin cambios."],
    before: "Quedan menos de 2 días – elige un plan y mantén tus datos sin cambios.",
  },
  // One sentence per number: "día" / "días" went in the middle.
  "trialBanner.pro.daysLeftOne": { pieces: ["Te quedan ¤ ¤ de prueba Pro.", "día"], before: "Te quedan ¤ día de prueba Pro." },
  "trialBanner.pro.daysLeftMany": { pieces: ["Te quedan ¤ ¤ de prueba Pro.", "días"], before: "Te quedan ¤ días de prueba Pro." },
  // The refund toast: the wallet and the stock went in as pieces.
  "refundDialog.refundedAmount": { pieces: ["¤ devueltos¤."], before: "¤ devueltos." },
  "refundDialog.refundedToWallet": {
    pieces: ["¤ devueltos¤.", "a la cartera de la clienta"],
    before: "¤ devueltos a la cartera de la clienta.",
  },
  "refundDialog.restockedOne": { pieces: ["1 producto vuelve", "¤ al stock."], before: "1 producto vuelve al stock." },
  "refundDialog.restockedMany": { pieces: ["¤ productos vuelven", "¤ al stock."], before: "¤ productos vuelven al stock." },
  // The invoice notice: "Esta cita" / "Esta venta" opened the sentence.
  "refundDialog.rectifyVisit": {
    pieces: [
      "Esta cita",
      "¤ tiene la factura <>¤</> emitida. La devolución no la modifica: emite una factura rectificativa por el importe devuelto desde Facturas.",
    ],
    before:
      "Esta cita tiene la factura ¤ emitida. La devolución no la modifica: emite una factura rectificativa por el importe devuelto desde Facturas.",
  },
  "refundDialog.rectifySale": {
    pieces: [
      "Esta venta",
      "¤ tiene la factura <>¤</> emitida. La devolución no la modifica: emite una factura rectificativa por el importe devuelto desde Facturas.",
    ],
    before:
      "Esta venta tiene la factura ¤ emitida. La devolución no la modifica: emite una factura rectificativa por el importe devuelto desde Facturas.",
  },
  // The price of the plan was in a <span> of its own.
  "upgradeCta.fromPrice": { pieces: ["Desde", "¤ €/mes"], before: "Desde ¤ €/mes" },
  // Links inside the sentence.
  "cookieBanner.body": {
    pieces: [
      "Utilizamos cookies propias y de terceros para asegurar el correcto funcionamiento del sitio y, con tu consentimiento, para medir el tráfico y mostrar contenido relevante. Puedes aceptar todas las cookies, rechazar las no esenciales o configurar tus preferencias por categoría, conforme al <>Art. 22.2 de la LSSI</> y al RGPD. Más información en nuestra",
      "política de privacidad",
    ],
    before:
      "Utilizamos cookies propias y de terceros para asegurar el correcto funcionamiento del sitio y, con tu consentimiento, para medir el tráfico y mostrar contenido relevante. Puedes aceptar todas las cookies, rechazar las no esenciales o configurar tus preferencias por categoría, conforme al Art. 22.2 de la LSSI y al RGPD. Más información en nuestra política de privacidad.",
  },
  "acceptInvite.terms": {
    pieces: ["Acepto los", "Términos del servicio", "(incluido el encargo del tratamiento, art. 28 RGPD) y la", "Política de privacidad"],
    before:
      "Acepto los Términos del servicio (incluido el encargo del tratamiento, art. 28 RGPD) y la Política de privacidad.",
  },
  // The demo's specialties, single words the golden list leaves out.
  ...Object.fromEntries(
    SPECIALTIES.map((s) => {
      const [key, word] = s.split(":");
      return [`bookingDemo.example.${key}`, { pieces: [], before: word }];
    }),
  ),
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

// The money slots a sentence gained when its fixed "€" became the salon's
// currency (money lot), filled as a Spanish salon sees them: the text is the
// one the screen showed before.
const SPAIN_MONEY: Record<string, Record<string, string>> = {
  "refundDialog.amountLabel": {
    currency: "€"
  }
};
const inSpain = (k: string, s: string) =>
  Object.entries(SPAIN_MONEY[k] ?? {}).reduce((t, [n, v]) => t.split(`{${n}}`).join(v), s);
/** Written after the move, for something the screens did not do before. */
const ADDED_LATER = new Set(["twoFactor.passwordFirst"]);
/** Said more than was true: no error report depends on that box. */
const SHORTENED = new Set(["cookieBanner.analytics"]);
check(
  "every moved sentence is word for word a text of the screens",
  moved.filter((k) => !JOINED[k] && !ADDED_LATER.has(k) && !SHORTENED.has(k) && !goldenWords.has(words(inSpain(k, esAll[k])))).map((k) => `${k}: ${esAll[k]}`),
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
check("the refund summary, as it read before", richSegments(esAll["refundDialog.summary"], {
  method: "Efectivo · Ana Pérez",
  amount: "12,50 €",
  refunded: esAll["refundDialog.alreadyRefunded"].replace("{amount}", "5,00 €"),
  wallet: "",
}), [
  { text: "Efectivo · Ana Pérez. Puedes devolver hasta " },
  { tag: "b", text: "12,50 €" },
  { text: " (ya se devolvieron 5,00 €). El dinero se devuelve en el salón." },
]);
check("the panel access sentence", richSegments(esAll["panelAccess.signsInWith"], { email: "ana@example.com" }), [
  { text: "Entrará con " },
  { tag: "b", text: "ana@example.com" },
  { text: ". Elige una contraseña para dársela." },
]);
check("the two links of the invitation's terms", richSegments(esAll["acceptInvite.terms"]), [
  { text: "Acepto los " },
  { tag: "terms", text: "Términos del servicio" },
  { text: " (incluido el encargo del tratamiento, art. 28 RGPD) y la " },
  { tag: "privacy", text: "Política de privacidad" },
  { text: "." },
]);
check("the cookie banner's privacy link", richSegments(esAll["cookieBanner.body"]).slice(-2), [
  { tag: "a", text: "política de privacidad" },
  { text: "." },
]);

console.log("\n=== the test script runs this spec ===");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
check(
  "npm test runs lib/shared-pieces-texts.spec.ts",
  String(pkg.scripts.test).includes("lib/shared-pieces-texts.spec.ts"),
  true,
);

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
