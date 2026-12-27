/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/lib-leftovers-texts.spec.ts
 *
 * The last lib helpers that wrote Spanish whatever the salon's language
 * read their sentences from the catalogue (messages/*.json, under
 * "libLeftovers"): the salon's public page (title and description for
 * Google, the opening-hours days, the schema.org catalogue name), loyalty
 * points expiry, the help centre's labels and support categories, the image
 * for social media, and the import's error CSV header.
 *
 * Each helper takes a translator, Spanish when none is given, so its own
 * spec is unchanged. This spec holds every Spanish sentence to the text the
 * code had before the move (¤ where a value goes), keeps the two catalogues
 * in step, runs the helpers in English so no key leaks, and checks the
 * screens pass their translator.
 *
 * Left out on purpose:
 *  - lib/public-booking.ts BOOKING_CHOICE_TEXT: the consent sentences the
 *    backend records word for word as shown (marketing-consent.ts); they
 *    change only together with the backend.
 *  - lib/cash-session.ts "50 €" and the like: the euro lot.
 *  - lib/analytics-charts.ts "Completed"/"No Show": API keys, the screens
 *    already show them through the catalogue (analytics.*).
 *  - Plan names (Esencial, Pro, Empresa): product names.
 */
import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import { getTranslation, type Translate } from "./translate";
import * as seo from "./salon-seo";
import * as points from "./loyalty-points";
import * as help from "./help";
import * as importErrors from "./import-errors";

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
const pick = (all: Record<string, string>) =>
  Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith("libLeftovers.")));
const esTexts = pick(flatten(es));
const enTexts = pick(flatten(en));
const read = (file: string) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

console.log("=== every Spanish sentence reads as the code had it ===");
// The literal as it was in the code; ¤ where a value went.
const BEFORE: Record<string, string> = {
  "libLeftovers.salonSeo.titleWithCity": "¤ en ¤ · Reserva cita online",
  "libLeftovers.salonSeo.title": "¤ · Reserva cita online",
  "libLeftovers.salonSeo.descriptionWithCity": "Reserva tu cita online en ¤, ¤.",
  "libLeftovers.salonSeo.description": "Reserva tu cita online en ¤.",
  "libLeftovers.salonSeo.servicesList": "Servicios: ¤.",
  "libLeftovers.salonSeo.servicesCatalogue": "Servicios",
  "libLeftovers.salonSeo.hoursJoin": " y ",
  "libLeftovers.salonSeo.days.monday": "Lunes",
  "libLeftovers.salonSeo.days.tuesday": "Martes",
  "libLeftovers.salonSeo.days.wednesday": "Miércoles",
  "libLeftovers.salonSeo.days.thursday": "Jueves",
  "libLeftovers.salonSeo.days.friday": "Viernes",
  "libLeftovers.salonSeo.days.saturday": "Sábado",
  "libLeftovers.salonSeo.days.sunday": "Domingo",
  "libLeftovers.loyaltyPoints.oneMonth": "1 mes",
  "libLeftovers.loyaltyPoints.months": "¤ meses",
  "libLeftovers.loyaltyPoints.oneDay": "1 día",
  "libLeftovers.loyaltyPoints.days": "¤ días",
  "libLeftovers.loyaltyPoints.rule": "Tus puntos caducan si pasan ¤ sin visitas",
  "libLeftovers.help.listAnd": "¤ y ¤",
  "libLeftovers.help.onePlan": "Plan ¤",
  "libLeftovers.help.plans": "Planes ¤",
  "libLeftovers.help.audience.owner": "Solo quien dirige el salón",
  "libLeftovers.help.audience.managers": "Dirección y administración del salón",
  "libLeftovers.help.category.error": "Algo falla",
  "libLeftovers.help.category.cobros": "Cobros de KiraRoom",
  "libLeftovers.help.category.facturas": "Facturas y Verifactu",
  "libLeftovers.help.category.cuenta": "Cuenta y accesos",
  "libLeftovers.help.category.datos": "Datos",
  "libLeftovers.help.category.otro": "Otro",
  "libLeftovers.shareDownload.headline": "Reserva tu cita",
  "libLeftovers.shareDownload.scan": "Escanea con la cámara del móvil · Reserva 24 h",
  "libLeftovers.shareDownload.imageFailed": "No se pudo crear la imagen",
  "libLeftovers.importErrors.row": "Fila",
  "libLeftovers.importErrors.errors": "Errores",
  "libLeftovers.loyaltyPoints.point": "¤ punto",
  "libLeftovers.loyaltyPoints.points": "¤ puntos",
};
const asItRead = (s: string) => s.replace(/\{\w+\}/g, "¤");
check("the moved sentences are exactly these", Object.keys(esTexts).sort(), Object.keys(BEFORE).sort());
for (const [key, before] of Object.entries(BEFORE)) check(key, asItRead(esTexts[key] ?? ""), before);

console.log("\n=== the two languages say the same things ===");
const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
check("English has the same sentences", Object.keys(enTexts).sort(), Object.keys(esTexts).sort());
check(
  "same values in both",
  Object.keys(esTexts).filter((k) => JSON.stringify(names(esTexts[k])) !== JSON.stringify(names(enTexts[k] ?? ""))),
  [],
);
check("English is not Spanish", Object.keys(esTexts).filter((k) => /[áéíóúñ]/.test(enTexts[k] ?? "")), []);

console.log("\n=== Spanish by default, word for word as before ===");
const PAGE = {
  name: "Salón Luna",
  description: null,
  address: { street: "Calle Mayor 1", city: "Madrid", postalCode: "28013", state: "Madrid" },
  services: [{ name: "Corte" }, { name: "Tinte" }],
} as any;
check("title", seo.metaTitle(PAGE), "Salón Luna en Madrid · Reserva cita online");
check("title without city", seo.metaTitle({ ...PAGE, address: { ...PAGE.address, city: "" } }), "Salón Luna · Reserva cita online");
check("description", seo.metaDescription(PAGE), "Reserva tu cita online en Salón Luna, Madrid. Servicios: Corte, Tinte.");
check(
  "description without city",
  seo.metaDescription({ ...PAGE, address: { ...PAGE.address, city: null }, services: [] }),
  "Reserva tu cita online en Salón Luna.",
);
const SHIFTS = { monday: [{ openTime: "10:00", closeTime: "14:00" }, { openTime: "17:00", closeTime: "20:00" }] } as any;
check("hours rows", seo.openingHoursRows({ monday: { openTime: "10:00", closeTime: "14:00" } } as any, SHIFTS)[0], {
  key: "monday",
  day: "Lunes",
  hours: "10:00 – 14:00 y 17:00 – 20:00",
});
check("loyalty rule", [points.expiryRuleText(365), points.expiryRuleText(30), points.expiryRuleText(45), points.expiryRuleText(1)], [
  "Tus puntos caducan si pasan 12 meses sin visitas",
  "Tus puntos caducan si pasan 1 mes sin visitas",
  "Tus puntos caducan si pasan 45 días sin visitas",
  "Tus puntos caducan si pasan 1 día sin visitas",
]);
check("plans", [help.plansLabel(["pro"]), help.plansLabel(["pro", "empresa"])], ["Plan Pro", "Planes Pro y Empresa"]);
check("audience", [help.audienceLabel("owner"), help.audienceLabel("managers")], [
  "Solo quien dirige el salón",
  "Dirección y administración del salón",
]);
check("support categories (constant kept)", help.SUPPORT_CATEGORY_NAMES.facturas, "Facturas y Verifactu");
check("CSV header", importErrors.errorRowsCsv([{ row: 2, fields: [], data: { Nombre: "Ana" } }]).split("\r\n")[0], "﻿Nombre,Fila,Errores");

console.log("\n=== in English, and no key leaks ===");
const asked = new Set<string>();
const enT: Translate = (key, params) => {
  asked.add(key);
  return getTranslation("en", key, params);
};
const out: unknown[] = [
  seo.metaTitle(PAGE, enT),
  seo.metaTitle({ ...PAGE, address: { ...PAGE.address, city: "" } }, enT),
  seo.metaDescription(PAGE, enT),
  seo.metaDescription({ ...PAGE, address: { ...PAGE.address, city: null } }, enT),
  seo.openingHoursRows({ monday: { openTime: "10:00", closeTime: "14:00" } } as any, SHIFTS, enT),
  [365, 30, 45, 1].map((d) => points.expiryRuleText(d, enT)),
  [1, 25].map((n) => points.pointsText(n, enT)),
  help.plansLabel(["pro"], enT),
  help.plansLabel(["esencial", "pro"], enT),
  help.audienceLabel("owner", enT),
  help.audienceLabel("managers", enT),
  help.supportCategoryNames(enT),
  importErrors.errorRowsCsv([], enT),
  enT("libLeftovers.salonSeo.servicesCatalogue"),
  enT("libLeftovers.shareDownload.headline"),
  enT("libLeftovers.shareDownload.scan"),
  enT("libLeftovers.shareDownload.imageFailed"),
];
const text = JSON.stringify(out);
check("no key comes back as itself", [...asked].filter((k) => !(k in enTexts)), []);
check("no Spanish word left", /Reserva|Servicios|Lunes|meses|días|Planes|salón|Fila/.test(text), false);
check("English title", seo.metaTitle(PAGE, enT), "Salón Luna in Madrid · Book online");
check("English hours", seo.openingHoursRows({}, SHIFTS, enT)[0], {
  key: "monday",
  day: "Monday",
  hours: "10:00 – 14:00 and 17:00 – 20:00",
});
check("English rule", points.expiryRuleText(365, enT), "Your points expire after 12 months without a visit");
check("every sentence is used", Object.keys(enTexts).filter((k) => !asked.has(k)), []);

console.log("\n=== the screens pass the salon's language ===");
const PASSES: Array<[string, string]> = [
  ["app/sites/[salonName]/page.tsx", "metaTitle(page, salonT)"],
  ["app/sites/[salonName]/page.tsx", "metaDescription(page, salonT)"],
  ["app/sites/[salonName]/page.tsx", "translatorFor(page.language)));"],
  ["app/sites/[salonName]/salon-booking-page.tsx", "initialData.openingShifts, t)"],
  ["app/dashboard/loyalty/page.tsx", "expiryRuleText(form.pointsExpirationDays, t) }"],
  ["app/dashboard/ayuda/article-content.tsx", "audienceLabel(article.audience, t)"],
  ["app/dashboard/ayuda/page.tsx", "plansLabel(a.plans, t)"],
  ["app/dashboard/components/help-panel.tsx", "plansLabel(a.plans, t)"],
  ["app/dashboard/ayuda/support-chat.tsx", "supportCategoryNames(t)[proposal.category]"],
  ["app/dashboard/clients/import/page.tsx", "errorRowsCsv(errors, t)"],
  ["app/dashboard/compartir/page.tsx", "url: info.url }, tRef.current)"],
];
for (const [file, call] of PASSES) check(`${file}: ${call}`, read(file).includes(call), true);
// The code only: the file's comments still quote the Spanish.
const share = read("lib/share-download.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
check("the social image reads its three sentences", ["headline", "scan", "imageFailed"].every((k) => share.includes(`"libLeftovers.shareDownload.${k}"`)), true);
check("the social image has no Spanish of its own", /Reserva tu cita"|Escanea con|No se pudo crear/.test(share), false);

console.log(`\nPass: ${pass}, Fail: ${fail}`);
if (fail > 0) process.exit(1);
