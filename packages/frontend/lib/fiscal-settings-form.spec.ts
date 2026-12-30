/**
 * Ajustes > Fiscal: the issuer fields load from what is stored, and a save
 * sends only what the user changed.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/fiscal-settings-form.spec.ts
 *
 * The page used to load the razón social and the ID type empty and send the
 * whole form on every save, so it erased the stored razón social.
 */
import {
  changedFiscalFields,
  fiscalChangeSummary,
  issuerFieldsFromSettings,
  pollVerifactuStatus,
  VERIFACTU_IDLE_POLL_MS,
  asksZeroRate,
  zeroRateMissing,
  zeroRateOptionKey,
  zeroRateOptionsFor,
  zeroRateTreatmentFrom,
} from "./fiscal-settings-form";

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

check("verifactu with no answer for the 0 % cannot be saved", zeroRateMissing({ fiscalMode: "verifactu" }), true);
check("«No uso el 0 %» is an answer", zeroRateMissing({ fiscalMode: "verifactu", zeroRateTreatment: "none" }), false);
check("another fiscal mode does not ask", zeroRateMissing({ fiscalMode: "none" }), false);
check("the stored choice loads", zeroRateTreatmentFrom({ zeroRateTreatment: "E1" }), "E1");
check("anything else stored loads as no choice", zeroRateTreatmentFrom({ zeroRateTreatment: "E9" }), undefined);
check("a salon with it active is polled", pollVerifactuStatus(60_000)({ state: { data: { active: true } } }), 60_000);
check("so is one that left with records queued", pollVerifactuStatus(60_000)({ state: { data: { active: false, pending: 2 } } }), 60_000);
check("a salon without it, slowly", pollVerifactuStatus(60_000)({ state: { data: { active: false, pending: 0 } } }), VERIFACTU_IDLE_POLL_MS);
check("a failed first call is tried again, slowly", pollVerifactuStatus(60_000)({ state: {} }), VERIFACTU_IDLE_POLL_MS);

check(
  "the razón social, the type and the NIF load from the response",
  issuerFieldsFromSettings({
    fiscalSettings: { tenantNif: "B12345674" },
    taxId: "B12345674",
    taxIdType: "cif",
    legalName: "Peluquería Ejemplo S.L.",
  }),
  { tenantNif: "B12345674", taxIdType: "cif", legalName: "Peluquería Ejemplo S.L." },
);
check(
  "the NIF column wins over the settings mirror",
  issuerFieldsFromSettings({ fiscalSettings: { tenantNif: "OLD" }, taxId: "B12345674" }).tenantNif,
  "B12345674",
);
check(
  "the mirror fills an empty column",
  issuerFieldsFromSettings({ fiscalSettings: { tenantNif: "12345678Z" }, taxId: null }).tenantNif,
  "12345678Z",
);
check(
  "nothing stored: empty fields and NIF as the type",
  issuerFieldsFromSettings({ fiscalSettings: {}, taxId: null, taxIdType: null, legalName: null }),
  { tenantNif: "", taxIdType: "nif", legalName: "" },
);

const loaded = {
  fiscalMode: "none",
  defaultSeries: "A",
  defaultTaxRate: 21,
  pricesIncludeTax: false,
  diputacion: null as string | null,
  tenantNif: "B12345674",
  taxIdType: "cif",
  legalName: "Peluquería Ejemplo S.L.",
};
check("nothing changed: nothing is sent", changedFiscalFields({ ...loaded }, loaded), {});
check(
  "changing the series sends only the series, never the razón social",
  changedFiscalFields({ ...loaded, defaultSeries: "B" }, loaded),
  { defaultSeries: "B" },
);
check(
  "clearing the razón social is sent, so the server can refuse it",
  changedFiscalFields({ ...loaded, legalName: "" }, loaded),
  { legalName: "" },
);
check(
  "a salon without a razón social that does not type one sends nothing",
  changedFiscalFields({ ...loaded, legalName: "", pricesIncludeTax: true }, { ...loaded, legalName: "" }),
  { pricesIncludeTax: true },
);

check("0 % by default asks what it means, with no Verifactu", asksZeroRate({ fiscalMode: "none", defaultTaxRate: 0 }), true);
check("any other rate does not ask", asksZeroRate({ fiscalMode: "none", defaultTaxRate: 7 }), false);
check("E7 and E8 are offered under IGIC", zeroRateOptionsFor("igic").filter((o) => o === "E7" || o === "E8"), ["E7", "E8"]);
check("and under no other regime", zeroRateOptionsFor("iva").some((o) => o === "E7" || o === "E8"), false);
check("each regime names its own law", zeroRateOptionKey("igic", "E1"), "invoices.fiscalSettings.zeroRateOptionIgic.E1");
check("what is the same everywhere has one text", zeroRateOptionKey("igic", "S1"), "invoices.fiscalSettings.zeroRateOption.S1");

// The confirmation before risky fiscal changes (C12).
const risk = { tenantNif: "B12345674", defaultSeries: "A", defaultTaxRate: 21, taxRegime: "iva" as const, pricesIncludeTax: true };
check("no risky change: no dialog", fiscalChangeSummary({ ...risk }, risk), []);
check(
  "the 0 % changed with Verifactu on asks",
  fiscalChangeSummary(
    { ...risk, fiscalMode: "verifactu", zeroRateTreatment: "E1" as const },
    { ...risk, fiscalMode: "verifactu", zeroRateTreatment: "N1" as const },
  ).map((l) => l.key),
  ["invoices.fiscalSettings.confirmZeroRate"],
);
check(
  "choosing it while activating does not ask twice",
  fiscalChangeSummary(
    { ...risk, fiscalMode: "verifactu", zeroRateTreatment: "E1" as const },
    { ...risk, fiscalMode: "none" },
  ).map((l) => l.key),
  ["invoices.fiscalSettings.confirmVerifactu"],
);
check(
  "who makes the invoices is confirmed, both ways",
  [
    fiscalChangeSummary({ ...risk, externalInvoicing: true }, risk),
    fiscalChangeSummary({ ...risk, externalInvoicing: false }, { ...risk, externalInvoicing: true }),
    fiscalChangeSummary({ ...risk, externalInvoicing: false }, risk),
  ].map((lines) => lines.map((l) => l.key)),
  [["invoices.fiscalSettings.confirmExternalOn"], ["invoices.fiscalSettings.confirmExternalOff"], []],
);
check("the rate alone does not ask", fiscalChangeSummary({ ...risk, defaultTaxRate: 10 }, risk), []);
check(
  "a new NIF and series say what the new invoices carry",
  fiscalChangeSummary({ ...risk, tenantNif: "12345678z", defaultSeries: "b" }, risk).map((l) => [l.key, l.params]),
  [
    ["invoices.fiscalSettings.confirmTaxId", { taxId: "12345678Z" }],
    ["invoices.fiscalSettings.confirmSeries", { series: "B" }],
  ],
);
check(
  "switching to tax on top: 30,00 € now costs 36,30 €",
  fiscalChangeSummary({ ...risk, pricesIncludeTax: false }, risk),
  [
    {
      key: "invoices.fiscalSettings.confirmPrices",
      params: { price: "30,00 €", before: "30,00 €", after: "36,30 €", tax: "IVA" },
    },
  ],
);
check(
  "to IGIC at 9,5 % with tax on top: regime and price lines",
  fiscalChangeSummary(
    { ...risk, taxRegime: "igic", defaultTaxRate: 9.5, pricesIncludeTax: false },
    { ...risk, pricesIncludeTax: false },
  ).map((l) => l.params),
  [
    { tax: "IGIC", previous: "IVA", rate: "9,5" },
    { price: "30,00 €", before: "36,30 €", after: "32,85 €", tax: "IGIC" },
  ],
);

console.log(`\n${pass} passed, ${fail} failed`);
{
  const base = { tenantNif: "B1", defaultSeries: "A", defaultTaxRate: 21, taxRegime: "iva" as const, pricesIncludeTax: true };
  const on = fiscalChangeSummary({ ...base, fiscalMode: "verifactu" }, { ...base, fiscalMode: "none" }).map((l) => l.key);
  const same = fiscalChangeSummary({ ...base, fiscalMode: "verifactu" }, { ...base, fiscalMode: "verifactu" });
  if (on.includes("invoices.fiscalSettings.confirmVerifactu") && same.length === 0) pass++;
  else {
    fail++;
    console.error("switching VERI*FACTU on must ask for confirmation, once");
  }
}

if (fail > 0) process.exit(1);
