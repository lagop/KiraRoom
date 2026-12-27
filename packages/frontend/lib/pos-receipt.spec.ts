/** The till's ticket: the invoice's lines and total apart from the visit's. Run: npx ts-node --project tsconfig.test.json --transpile-only lib/pos-receipt.spec.ts */
import { grossCents, receiptParts, type ReceiptLine } from "./pos-receipt";

let pass = 0;
let fail = 0;
function check(label: string, actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.log(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`);
  }
}

const line = (over: Partial<ReceiptLine>): ReceiptLine => ({
  kind: "service",
  description: "x",
  quantity: 1,
  unitPriceCents: 0,
  discountCents: 0,
  totalCents: 0,
  taxRate: 21,
  taxCents: 0,
  onInvoice: true,
  ...over,
});
const invoice = { id: "i", number: "T000001", full: false, totalCents: 1200 };

console.log("\n[receiptParts] what the invoice number stands for");
{
  const visit = line({ kind: "appointment", description: "Corte", totalCents: 1400, onInvoice: false });
  const product = line({ kind: "product", description: "Champú", totalCents: 1200 });
  const out = receiptParts({ invoice, lines: [visit, product], loyaltyDiscountCents: 0 });
  check("a visit and a product: two blocks", [out.split, out.invoiced, out.rest], [true, [product], [visit]]);

  const points = receiptParts({
    invoice,
    lines: [{ ...visit, loyaltyDiscountCents: 300 }, { ...product, loyaltyDiscountCents: 200 }],
    loyaltyDiscountCents: 500,
  });
  check("the points of each block", [points.invoicedLoyaltyCents, points.restLoyaltyCents], [200, 300]);

  const alone = receiptParts({ invoice, lines: [product], loyaltyDiscountCents: 0 });
  check("only what is on the invoice: one block", [alone.split, alone.invoiced.length], [false, 1]);

  const gift = line({ kind: "loyalty_gift", onInvoice: false });
  check("a loyalty gift at 0,00 does not split it", receiptParts({ invoice, lines: [product, gift], loyaltyDiscountCents: 0 }).split, false);

  const none = receiptParts({ invoice: null, lines: [{ ...visit }], loyaltyDiscountCents: 0 });
  check("no invoice: one block with every line", [none.split, none.invoiced.length], [false, 1]);
}

console.log("\n[grossCents] the lines less their discounts are the total");
check("55 € with 11 € off prints 55 and −11", grossCents(line({ totalCents: 4400, discountCents: 1100 })), 5500);
check("points go back on too", grossCents(line({ totalCents: 0, loyaltyDiscountCents: 500 })), 500);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
