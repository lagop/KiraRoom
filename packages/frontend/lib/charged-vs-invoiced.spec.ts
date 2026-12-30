/**
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/charged-vs-invoiced.spec.ts
 */
import { chargedState } from "./charged-vs-invoiced";

let fail = 0;
function check(name: string, ok: boolean) {
  if (!ok) fail++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}`);
}
const of = (chargedCents: number, invoicedCents: number) => ({
  chargedCents,
  invoicedCents,
  differenceCents: chargedCents - invoicedCents,
  autoInvoiceAppointments: false,
});

check("charged with no invoice", chargedState(of(4_400_000, 385_851)) === "missing");
check("invoiced more than charged", chargedState(of(1000, 5000)) === "over");
check("the same", chargedState(of(5000, 5000)) === "match");
check("a few cents are rounding, either way", chargedState(of(5099, 5000)) === "match" && chargedState(of(5000, 5099)) === "match");
check("one euro is not", chargedState(of(5100, 5000)) === "missing");
check("an empty quarter says nothing", chargedState(of(0, 0)) === "none");
check(
  "the salon invoices with another system: said whatever the figures, also when they match or are empty",
  [of(4_400_000, 0), of(5000, 5000), of(0, 0)].every((c) => chargedState({ ...c, externalInvoicing: true }) === "external"),
);
check("an older server says nothing", chargedState(undefined) === "none");

if (fail) process.exit(1);
