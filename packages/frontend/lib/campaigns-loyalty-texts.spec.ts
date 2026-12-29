/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/campaigns-loyalty-texts.spec.ts
 *
 * The email campaigns screen (app/dashboard/email-campaigns) and the loyalty
 * screen (app/dashboard/loyalty) read their sentences from the catalogue
 * (messages/*.json, under "email_campaigns" and "loyalty"). A key that is
 * missing shows as the key itself on the screen, so this keeps the screens
 * and the two catalogues in step, and checks that every Spanish sentence
 * the move added is word for word one the screens showed before
 * (lib/campaigns-loyalty-texts.golden.json, made by scripts/golden-texts.js
 * before the move).
 */
import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import golden from "./campaigns-loyalty-texts.golden.json";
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
const GROUPS = ["email_campaigns", "loyalty"];
const inGroups = (all: Record<string, string>) =>
  Object.fromEntries(Object.entries(all).filter(([k]) => GROUPS.some((g) => k.startsWith(`${g}.`))));
const esTexts = inGroups(esAll);
const enTexts = inGroups(enAll);
// The sentences this move added: the "screen" part of each group.
const MOVED = ["email_campaigns.screen.", "loyalty.screen."];
const moved = Object.keys(esTexts).filter((k) => MOVED.some((p) => k.startsWith(p)));

const root = path.join(__dirname, "..");
const files = ["app/dashboard/email-campaigns/page.tsx", "app/dashboard/loyalty/page.tsx"];
const sources = files.map((file) => ({ file, text: fs.readFileSync(path.join(root, file), "utf8") }));

console.log("\n=== the screens and the catalogue ===");
// Every catalogue key written in full in the screens, in t("…") or in a table
// of keys (the reward types).
const used = new Set<string>();
for (const { text } of sources) {
  for (const m of text.matchAll(/["`]((?:email_campaigns|loyalty|common)\.[\w.]+)["`]/g)) used.add(m[1]);
}
// The keys put together at run time, each with every value it can take.
const CAMPAIGN_TYPES = ["newsletter", "promotion", "announcement", "reminder", "review_request", "loyalty", "reengagement", "custom"];
const CAMPAIGN_ACTIONS = ["delete", "send", "sendAll", "activate", "deactivate", "unschedule", "archive", "unarchive", "retryFailed"];
const BUILT = [
  { pattern: "`email_campaigns.${getCampaignTypeLabel(campaign.campaignType)}`", keys: CAMPAIGN_TYPES.map((v) => `email_campaigns.${v}`) },
  {
    pattern: "`email_campaigns.confirm.${",
    keys: CAMPAIGN_ACTIONS.flatMap((a) => ["title", "description", "cta"].map((p) => `email_campaigns.confirm.${a}.${p}`)),
  },
  { pattern: "`loyalty.screen.enrolled_via.${m.enrolledVia}`", keys: ["auto", "portal", "staff"].map((v) => `loyalty.screen.enrolled_via.${v}`) },
];
for (const b of BUILT) {
  check(`the screens still build ${b.keys[0].replace(/\.[^.]+$/, ".…")}`, sources.some(({ text }) => text.includes(b.pattern)), true);
  b.keys.forEach((k) => used.add(k));
}
const builtElsewhere = sources.flatMap(({ file, text }) =>
  [...text.matchAll(/`(?:email_campaigns|loyalty)\.[^`]*\$\{[^`]*`/g)]
    .filter((m) => !/^`email_campaigns\.(\$\{getCampaignTypeLabel|confirm\.\$\{)|^`loyalty\.screen\.enrolled_via\.\$\{/.test(m[0]))
    .map((m) => `${file}: ${m[0]}`),
);
check("no other key is built at run time", builtElsewhere, []);
check("the screens ask for sentences", used.size > 200, true);
check("every sentence a screen asks for is in the Spanish catalogue", [...used].filter((k) => !(k in esAll)), []);
check("every sentence a screen asks for is in the English catalogue", [...used].filter((k) => !(k in enAll)), []);
check("every moved sentence is used by a screen", moved.filter((k) => !used.has(k)), []);
check("English has the same sentences", Object.keys(enTexts).sort(), Object.keys(esTexts).sort());

console.log("\n=== the two languages say the same things ===");
// {{clientName}} is a variable of the email itself, written as such in both.
const names = (s: string) => [...s.replace(/\{\{\w+\}\}/g, "").matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const emailVars = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
const marks = (s: string) => [...s.matchAll(/<(\w+)>/g)].map((m) => m[1]).sort();
for (const [what, of] of [["values", names], ["email variables", emailVars], ["marked parts", marks]] as const) {
  check(
    `the same ${what} in both`,
    Object.keys(esTexts).filter((k) => JSON.stringify(of(esTexts[k])) !== JSON.stringify(of(enTexts[k] ?? ""))),
    [],
  );
}
check(
  "every value a moved sentence needs is given by the screen",
  sources.flatMap(({ file, text }) =>
    [...text.matchAll(/\bt\(\s*"((?:email_campaigns|loyalty)\.screen\.[^"]+)"\s*(,\s*\{[^}]*\})?/g)]
      .filter((m) => esAll[m[1]] && marks(esAll[m[1]]).length === 0)
      .filter((m) => names(esAll[m[1]]).some((n) => !new RegExp(`\\b${n}\\b`).test(m[2] ?? "")))
      .map((m) => `${file}: ${m[1]}`),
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
  // A text with values in it may have moved as its pieces: "Guardar
  // destinatarias" + the changes, "Socios" + the count.
  for (const piece of g.text.split("¤")) if (piece.trim()) goldenTexts.add(norm(piece));
}
// Sentences that read as one text before only with a value filled in.
const EXCEPTIONS: Record<string, { params: Record<string, string>; old: string }> = {
  // <option>15 días</option> … <option>90 días</option>: one sentence now.
  "email_campaigns.screen.days_option": { params: { days: "15" }, old: "15 días" },
};
// Changed since: the number comes with its word, "1 punto" (pointsText, loyalty-points.ts).
const CHANGED = new Set(["reward_summary", "points_added", "points_taken", "adjust_intro"].map((k) => `loyalty.screen.${k}`));
check(
  "every moved Spanish sentence is a text the screens showed before",
  moved.filter((k) => !goldenTexts.has(norm(esAll[k])) && !EXCEPTIONS[k] && !CHANGED.has(k)),
  [],
);
for (const [key, { params, old }] of Object.entries(EXCEPTIONS)) {
  check(`${key}, as it read before`, [fillParams(esAll[key], params), goldenTexts.has(old)], [old, true]);
}
check("the golden list has both screens", [...new Set((golden as Array<{ file: string }>).map((g) => g.file))], files);

console.log("\n=== sentences put together on the screen ===");
const S = (k: string, p: Record<string, unknown> = {}) => fillParams(esAll[k], p);
check(
  "a reward's line, as it read before",
  S("loyalty.screen.reward_summary", {
    what: S("loyalty.screen.discount_percent_off", { percent: 10 }),
    points: "200 puntos",
    used: S("loyalty.screen.redeemed_of", { used: 3, max: 50 }),
    until: S("loyalty.screen.valid_until_suffix", { date: "31/12/2026" }),
  }),
  "10 % de descuento · 200 puntos · canjeada 3 de 50 veces · hasta el 31/12/2026",
);
check("points added", S("loyalty.screen.points_added", { points: "1 punto", name: "Ana" }), "Sumados 1 punto a Ana");
check("points taken", S("loyalty.screen.points_taken", { points: "5 puntos", name: "Ana" }), "Restados 5 puntos a Ana");
check(
  "the members tab, as it read before",
  `${S("loyalty.screen.tab_members")} (4)`,
  "Socios (4)",
);
check(
  "a tier's line, as it read before",
  richSegments(esAll["loyalty.screen.tier_row"], { name: "Oro", points: 500, multiplier: 1.5 }),
  [{ tag: "b", text: "Oro" }, { text: " · desde 500 puntos acumulados · ×1.5" }],
);
check(
  "the adjust dialog's first line, as it read before",
  richSegments(esAll["loyalty.screen.adjust_intro"], { points: "120 puntos" }),
  [
    { text: "Tiene " },
    { tag: "b", text: "120 puntos" },
    { text: ". Los ajustes son para corregir: los puntos de las visitas y las ventas se suman solos." },
  ],
);
check(
  "the save-recipients button, as it read before",
  `${S("email_campaigns.screen.save_recipients")} (${[
    S("email_campaigns.screen.new_suffix", { count: 2 }),
    S("email_campaigns.screen.removed_suffix", { count: 1 }),
  ].join(", ")})`,
  "Guardar destinatarias (+2 nuevas, -1 quitadas)",
);
check(
  "an email variable stays as written",
  S("email_campaigns.screen.reengagement_subject_placeholder"),
  "¡Te extrañamos! {{discountCode}}",
);

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
