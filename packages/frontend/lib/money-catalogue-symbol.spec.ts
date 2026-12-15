/**
 * The catalogue sentences that had a fixed "€" now take the salon's currency
 * in a slot (money lot). For a Spanish salon each one reads as the screen
 * showed it before; for a Mexican salon it shows pesos; and every screen that
 * shows it passes the slot.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/money-catalogue-symbol.spec.ts
 */
import * as fs from "fs";
import * as path from "path";
import { translatorFor } from "./translate";
import { currencySymbol, formatMoney, formatMoneyShort, type MoneyFormat } from "./money-format";

let passed = 0;
let failed = 0;
function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "✓" : "✗"} ${label}`);
  if (!ok) {
    console.log(`      expected: ${JSON.stringify(expected)}`);
    console.log(`      actual:   ${JSON.stringify(actual)}`);
  }
}

const root = path.join(__dirname, "..");
const es = translatorFor("es");
const en = translatorFor("en");
// Intl puts a no-break space before "€"; the screens had a plain one.
const plain = (s: string) => s.replace(/ /g, " ");

const SPAIN: MoneyFormat = {};
const MEXICO: MoneyFormat = { locale: "es-MX", currency: "MXN" };

// What each screen passes, built with the salon's format.
const slots = (m: MoneyFormat): Record<string, Record<string, string>> => ({
  "appointments.deposit_amount": { currency: currencySymbol(m) },
  "services.price_euros": { currency: currencySymbol(m) },
  "services.pay_value_fixed": { currency: currencySymbol(m) },
  "services.price_invalid": { max: formatMoneyShort(100_000, m), amount: formatMoneyShort(0.5, m) },
  "services.online_price_low": { max: formatMoneyShort(100_000, m), amount: formatMoneyShort(0.5, m) },
  "loyalty.product_gift_help": { zero: formatMoneyShort(0, m) },
  "loyalty.other_gift_help": { zero: formatMoneyShort(0, m) },
  "pos.cash_session.float_label": { currency: currencySymbol(m) },
  "pos.cash_session.amount_label": { currency: currencySymbol(m) },
  "pos.cash_session.counted_label": { currency: currencySymbol(m) },
  "pos.gift_card_sale.amount_range": { min: formatMoneyShort(1, m), max: formatMoneyShort(10_000, m) },
  "pos.gift_card_sale.amount_label": { currency: currencySymbol(m) },
  "pos.product_list.price_label": { currency: currencySymbol(m) },
  "pos.product_list.cost_label": { currency: currencySymbol(m) },
  "giftCards.min_amount": { amount: formatMoneyShort(1, m) },
  "giftCards.amount_label": { currency: currencySymbol(m) },
  "giftCards.apply_amount_label": { currency: currencySymbol(m) },
  "refundDialog.amountLabel": { currency: currencySymbol(m) },
  "clients.import.services.columns": { example: formatMoney(25.5, m) },
});

// The Spanish the screens showed before this lot, word for word.
const BEFORE: Record<string, string> = {
  "appointments.deposit_amount": "Importe de la señal (€)",
  "services.price_euros": "Precio (€)",
  "services.pay_value_fixed": "Importe de la señal (€)",
  "services.price_invalid": "El precio tiene que ser un importe de 0 a 100.000 € con 2 decimales como máximo",
  "services.online_price_low": "Para cobrar online, el servicio tiene que costar al menos 0,50 €",
  "loyalty.product_gift_help":
    "Se entrega en el mostrador: el canje descuenta los puntos, añade al ticket una línea a 0 € («Regalo fidelidad») y saca una unidad del stock.",
  "loyalty.other_gift_help":
    "Se entrega en el mostrador: el canje descuenta los puntos y añade al ticket una línea a 0 € con la descripción.",
  "pos.cash_session.float_label": "Fondo de caja (€)",
  "pos.cash_session.amount_label": "Importe (€)",
  "pos.cash_session.counted_label": "Efectivo contado (€)",
  "pos.gift_card_sale.amount_range": "El importe va de 1 € a 10.000 €.",
  "pos.gift_card_sale.amount_label": "Importe (€) *",
  "pos.product_list.price_label": "Precio (€) *",
  "pos.product_list.cost_label": "Precio de coste (€)",
  "giftCards.min_amount": "Mínimo 1 €",
  "giftCards.amount_label": "Importe (€)",
  "giftCards.apply_amount_label": "Importe a aplicar (€)",
  "refundDialog.amountLabel": "Importe a devolver (€)",
  "clients.import.services.columns":
    'Servicio, Duración ("45 min", "1 h", "1:30"), Precio ("25" o "25,50 €"), Categoría y Descripción (opcionales).',
};

console.log("\n=== a Spanish salon reads what it read before ===");
const spain = slots(SPAIN);
for (const [key, before] of Object.entries(BEFORE)) {
  check(key, plain(es(key, spain[key])), before);
}

console.log("\n=== no fixed euro is left in these sentences ===");
for (const key of Object.keys(BEFORE)) {
  check(`${key} (es, en)`, [es(key).includes("€"), en(key).includes("€")], [false, false]);
}

console.log("\n=== a Mexican salon sees pesos ===");
const mexico = slots(MEXICO);
check("price label", es("services.price_euros", mexico["services.price_euros"]), "Precio ($)");
check(
  "gift card range",
  plain(es("pos.gift_card_sale.amount_range", mexico["pos.gift_card_sale.amount_range"])),
  "El importe va de $1 a $10,000.",
);
check("zero line", es("loyalty.other_gift_help", mexico["loyalty.other_gift_help"]).includes("una línea a $0 con"), true);
check("import example", es("clients.import.services.columns", mexico["clients.import.services.columns"]).includes('"$25.50"'), true);
check("short amounts keep cents when they have them", plain(formatMoneyShort(0.5)), "0,50 €");

console.log("\n=== every screen fills the slot ===");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
const CALLS: Array<[string, string, string]> = [
  ["app/dashboard/appointments/components/appointment-drawer/appointment-drawer.tsx", "appointments.deposit_amount", "currency"],
  ["app/dashboard/appointments/components/appointment-drawer/cards/SalonTermsCard.tsx", "appointments.deposit_amount", "currency"],
  ["components/Calendar/EditAppointmentPopover.tsx", "appointments.deposit_amount", "currency"],
  ["components/Calendar/NewAppointmentPopover.tsx", "appointments.deposit_amount", "currency"],
  ["app/dashboard/services/page.tsx", "services.price_euros", "currency"],
  ["app/dashboard/services/page.tsx", "services.pay_value_fixed", "currency"],
  ["app/dashboard/loyalty/page.tsx", "loyalty.product_gift_help", "zero"],
  ["app/dashboard/loyalty/page.tsx", "loyalty.other_gift_help", "zero"],
  ["app/dashboard/pos/components/cash-drawer.tsx", "pos.cash_session.float_label", "currency"],
  ["app/dashboard/pos/components/cash-drawer.tsx", "pos.cash_session.amount_label", "currency"],
  ["app/dashboard/pos/components/cash-drawer.tsx", "pos.cash_session.counted_label", "currency"],
  ["app/dashboard/pos/components/gift-card-sale-dialog.tsx", "pos.gift_card_sale.amount_range", "max"],
  ["app/dashboard/pos/components/gift-card-sale-dialog.tsx", "pos.gift_card_sale.amount_label", "currency"],
  ["app/dashboard/pos/products/page.tsx", "pos.product_list.price_label", "currency"],
  ["app/dashboard/pos/products/page.tsx", "pos.product_list.cost_label", "currency"],
  ["app/dashboard/gift-cards/page.tsx", "giftCards.min_amount", "amount"],
  ["app/dashboard/gift-cards/page.tsx", "giftCards.amount_label", "currency"],
  ["app/dashboard/gift-cards/page.tsx", "giftCards.apply_amount_label", "currency"],
  ["src/components/payments/RefundPaymentDialog.tsx", "refundDialog.amountLabel", "currency"],
];
for (const [file, key, slot] of CALLS) {
  const src = read(file);
  const calls = [...src.matchAll(new RegExp(`t\\(["']${key.replace(/\./g, "\\.")}["']([^)]*\\)?[^)]*)\\)`, "g"))];
  check(`${file}: ${key} gets {${slot}}`, calls.length > 0 && calls.every((c) => c[1].includes(`${slot}:`)), true);
}
const services = read("app/dashboard/services/page.tsx");
check("services form errors get {max} and {amount}", /services\.\$\{checked\.error\}`, \{\s*max:[\s\S]*amount:/.test(services), true);
check(
  "import page fills the example",
  read("app/dashboard/clients/import/page.tsx").includes("columnsKey, { example: formatMoney(25.5, money) }"),
  true,
);

console.log("\n=== the spec runs with the others ===");
const pkg = JSON.parse(read("package.json"));
check("in the test script", pkg.scripts.test.includes("lib/money-catalogue-symbol.spec.ts"), true);

console.log(`\nPass: ${passed}, Fail: ${failed}`);
if (failed > 0) process.exit(1);
