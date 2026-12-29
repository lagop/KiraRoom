/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/pos-texts.spec.ts
 *
 * The Caja screens (app/dashboard/pos: the till, its dialogs, the products
 * page) read their sentences from the catalogue (messages/*.json, under
 * "pos"). A key that is missing shows as the key itself on the screen, so
 * this keeps the screens and the two catalogues in step, and holds every
 * Spanish sentence the move added to the text it replaced, word for word
 * (lib/pos-texts.golden.json: the zone's texts as they read before the move).
 */
import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import golden from "./pos-texts.golden.json";
import { translatorFor } from "./translate";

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
const esPos = flatten((es as any).pos, "pos.");
const enPos = flatten((en as any).pos, "pos.");

// The groups this move added inside "pos".
const MOVED_GROUPS = ["till", "discount_editor", "gift_card_sale", "tender", "receipt", "product_list"];
// Written after the move: a sale whose answer never arrived (28 December 2026).
const ADDED_LATER = ["no_answer_title", "already_charged_title", "already_charged_desc", "earlier_sale_title", "earlier_sale_desc"].map(
  (k) => `pos.till.${k}`,
);
// Round 5 (29 December 2026): searching a client, who did a quick sale, a doubt that stays on the ticket.
const ROUND_5 = ["quote_offline", "client_not_found", "cashier", "doubt_desc", "doubt_check", "doubt_checking", "doubt_not_charged_title", "doubt_not_charged_desc", "doubt_still_offline"].map(
  (k) => `pos.till.${k}`,
);
ADDED_LATER.push(...ROUND_5);
const moved = Object.keys(esPos).filter((k) => MOVED_GROUPS.includes(k.split(".")[1]) && !ADDED_LATER.includes(k));

const root = path.join(__dirname, "..");
function zoneFiles(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return zoneFiles(rel);
    return /\.tsx?$/.test(entry.name) ? [rel] : [];
  });
}
const sources = zoneFiles("app/dashboard/pos").map((file) => ({ file, text: fs.readFileSync(path.join(root, file), "utf8") }));

console.log("\n=== the screens and the catalogue ===");
// Every catalogue key a screen names: in t("…"), and in TENDER_LABEL_KEYS.
const named = new Set<string>();
for (const { text } of sources) {
  for (const m of text.matchAll(/\bt\(\s*["']([\w.]+)["']/g)) named.add(m[1]);
  for (const m of text.matchAll(/["'](pos\.[\w.]+)["']/g)) named.add(m[1]);
}
check("the screens ask for sentences", moved.filter((k) => named.has(k)).length > 150, true);
check("every sentence a screen asks for is in the Spanish catalogue", [...named].filter((k) => !(k in esAll)), []);
check("every sentence a screen asks for is in the English catalogue", [...named].filter((k) => !(k in enAll)), []);
check("every sentence the move added is used by a screen", moved.filter((k) => !named.has(k)), []);

// A key put together at run time cannot be checked above; these are the
// only ones, and each is one of the names above or a key from lib/cash-session.
const builtAtRunTime = sources.flatMap(({ file, text }) =>
  [...text.matchAll(/\bt\(\s*(?!["'])([^\n,)]{0,60})/g)].map((m) => `${path.basename(file)}: t(${m[1].trim()}`),
);
check(
  "keys built at run time are the known ones",
  [...new Set(builtAtRunTime)].sort(),
  [
    // From before this move (keys from lib/cash-session and two literal keys).
    "cash-drawer.tsx: t(movementIssue",
    'cash-session-report.tsx: t(tone === "short" ? "pos.cash_session.short" : "pos.cash_sess',
    "page.tsx: t(TENDER_LABEL_KEYS[m]",
    "page.tsx: t(TENDER_LABEL_KEYS[m as keyof typeof TENDER_LABEL_KEYS]", // a sale already charged, by its methods
    "page.tsx: t(TENDER_LABEL_KEYS[quickSale.method]",
    'page.tsx: t(appointments.length === 1 ? "pos.till.appointments_added_one',
    "page.tsx: t(closedDrawer",
    "page.tsx: t(drawerIssueKey",
    "page.tsx: t(mustChooseProfessional ? \"pos.till.choose_who_did\" : \"pos.ti",
    "tender-panel.tsx: t(TENDER_LABEL_KEYS[m]",
    "tender-panel.tsx: t(TENDER_LABEL_KEYS[row.method]",
  ].sort(),
);

console.log("\n=== the two languages say the same things ===");
check("English has the same sentences under pos", Object.keys(enPos).sort(), Object.keys(esPos).sort());
const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
check(
  "the same values in both",
  Object.keys(esPos).filter((k) => JSON.stringify(names(esPos[k])) !== JSON.stringify(names(enPos[k] ?? ""))),
  [],
);
check("no sentence is empty", moved.filter((k) => !esPos[k].trim() || !(enPos[k] ?? "").trim()), []);
check(
  "every value a sentence needs is given by the screen",
  sources.flatMap(({ file, text }) =>
    [...text.matchAll(/\bt\(\s*["'](pos\.[\w.]+)["']\s*(,\s*\{[^}]*\})?/g)]
      .filter((m) => esPos[m[1]] && names(esPos[m[1]]).some((n) => !new RegExp(`\\b${n}\\b`).test(m[2] ?? "")))
      .map((m) => `${path.basename(file)}: ${m[1]}`),
  ),
  [],
);

console.log("\n=== the Spanish is the text it replaced ===");
const before = new Set((golden as { text: string }[]).map((g) => g.text));
const was = (text: string): string => {
  if (!before.has(text)) throw new Error(`not in the golden list: ${text}`);
  return text;
};
// A value as the golden list shows it: what was put into the text.
const asBefore = (s: string) => s.replace(/\{\w+\}/g, "¤");
// Sentences that were pieces on the screen (text, a value, more text) and
// are one sentence now, so a translation can put the value where it goes.
// Each is built from the pieces it was; the words between them are the
// ones the screen had there.
const joined: Record<string, string> = {
  // `${n} ${n === 1 ? "cita" : "citas"} en el ticket`
  "pos.till.appointments_added_one": was("¤ ¤ en el ticket").replace("¤ ¤", "¤ cita"),
  "pos.till.appointments_added_other": was("¤ ¤ en el ticket").replace("¤ ¤", "¤ citas"),
  // {r.name} ({r.pointsCost} puntos)
  // The number comes with its word (pointsText, loyalty-points.ts): "1 punto".
  "pos.till.reward_option": "¤ (¤)",
  "pos.till.summary_points_spent": "· Canjeados ¤",
  "pos.till.summary_points_earned": "· +¤",
  // Puedes descontar hasta un {maxStaffDiscount} % por línea.
  "pos.till.staff_limit_hint": `${was("Puedes descontar hasta un")} ¤ ${was("% por línea.")}`,
  // Descuento por puntos ({quote!.loyalty.rewardName})
  "pos.till.points_discount": `${was("Descuento por puntos (")}¤)`,
  // Subtotal {…}, descuento {…}.
  "pos.till.confirm_discount_amounts": `${was("Subtotal")} ¤${was(", descuento")} ¤.`,
  // <> Motivo: {discountReasons.join(" · ")}.</>
  "pos.till.confirm_discount_reason": `${was("Motivo:")} ¤.`,
  // {service} · {client}\n. El ticket que estás preparando no cambia.
  "pos.till.quick_sale_body": `¤ · ¤${was(". El ticket que estás preparando no cambia.")}`,
};
// The money slots a sentence gained when its fixed "€" became the salon's
// currency (money lot), filled as a Spanish salon sees them: the text is the
// one the screen showed before.
const SPAIN_MONEY: Record<string, Record<string, string>> = {
  "pos.gift_card_sale.amount_range": {
    min: "1 €",
    max: "10.000 €"
  },
  "pos.gift_card_sale.amount_label": {
    currency: "€"
  },
  "pos.product_list.price_label": {
    currency: "€"
  },
  "pos.product_list.cost_label": {
    currency: "€"
  },
  "pos.cash_session.float_label": {
    currency: "€"
  },
  "pos.cash_session.amount_label": {
    currency: "€"
  },
  "pos.cash_session.counted_label": {
    currency: "€"
  }
};
const inSpain = (k: string, s: string) =>
  Object.entries(SPAIN_MONEY[k] ?? {}).reduce((t, [n, v]) => t.split(`{${n}}`).join(v), s);
check(
  "every Spanish sentence the move added is a text the screens had",
  moved.filter((k) => !(k in joined) && !before.has(asBefore(inSpain(k, esPos[k])))),
  [],
);
check(
  "every joined sentence reads as its pieces did",
  Object.keys(joined).filter((k) => asBefore(esPos[k] ?? "") !== joined[k]),
  [],
);
check("the joined sentences are moved ones", Object.keys(joined).filter((k) => !moved.includes(k)), []);

console.log("\n=== reading a sentence ===");
const tEs = translatorFor("es");
const tEn = translatorFor("en");
check("a value goes in", tEs("pos.till.charge_amount", { amount: "12,00 €" }), "Cobrar 12,00 €");
check(
  "the professional warning, as it read before",
  tEs("pos.till.choose_professional", { name: "Corte" }),
  "Elige quién hizo «Corte»: sin profesional, su comisión no sería de nadie.",
);
check("a payment method in English", tEn("pos.tender.method_bank_transfer"), "Bank transfer");
check("the products page in English", tEn("pos.product_list.title"), "Products and stock");

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
