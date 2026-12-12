/**
 * What an invoice says, word by word: the PDF (both renderers) and the
 * messages the invoice forms answer with when something is typed wrong.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/invoice.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word of an invoice without this failing.
 *
 * A change to the snapshot is a change to what a salon's client reads on her
 * invoice. Make it on purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { createHash } from "crypto";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as invoiceDtos from "./dto/invoice.dto";
import * as emailDtos from "./dto/send-invoice-email.dto";
import { buildInvoiceDocument, discountLabel, InvoicePdfInput } from "./pdf/invoice-document";
import { renderInvoiceHtml } from "./pdf/invoice-template";
import { renderPlainInvoicePdf } from "./pdf/plain-pdf-writer";

const tenant = {
  name: "Salón Luna",
  legalName: "Luna Estética SL",
  taxId: "B12345674",
  address: { street: "Calle Mayor 1", city: "Madrid", state: "Madrid", postalCode: "28001", country: "ES" },
  email: "hola@salonluna.test",
  phone: "912 345 678",
};

const full: InvoicePdfInput = {
  tenant,
  invoice: {
    series: "A",
    number: "2026-000012",
    issueDate: "2026-10-31T10:00:00.000Z",
    recipientName: "Ana López García",
    recipientTaxId: "12345678Z",
    recipientAddress: { street: "Calle Luna 5", city: "Getafe", state: "Madrid", postalCode: "28901", country: "FR" },
    subtotalCents: 9917,
    totalCents: 12000,
    currency: "EUR",
    status: "cancelled",
    fiscalReference: "VF-REF-0001",
    fiscalHash: "A1B2C3D4E5F6",
  },
  lines: [
    { description: "Corte y peinado", quantity: 1, unitPriceCents: 2479, taxRate: 21, totalCents: 3000 },
    { description: "Color", quantity: 1, unitPriceCents: 4959, taxRate: 21, discountPct: 10, totalCents: 5400 },
    {
      description: "Tratamiento",
      quantity: 2,
      unitPriceCents: 1000,
      taxRate: 21,
      discountPct: 25,
      loyaltyDiscountCents: 500,
      totalCents: 1815,
    },
    {
      description: "Manicura",
      quantity: 1,
      unitPriceCents: 2000,
      taxRate: 10,
      discountPct: 30,
      loyaltyDiscountCents: 200,
      promotionDiscountCents: 300,
      promotionCode: "VERANO10",
      totalCents: 1540,
    },
    {
      description: "Champú",
      quantity: 1,
      unitPriceCents: 1000,
      taxRate: 21,
      discountPct: 40,
      loyaltyDiscountCents: 100,
      totalCents: 726,
    },
  ],
  taxBreakdown: [
    { rate: 10, baseCents: 1400, taxCents: 140 },
    { rate: 21, baseCents: 8517, taxCents: 1789 },
  ],
  taxLabel: "IVA",
  timezone: "Europe/Madrid",
};

const simplified: InvoicePdfInput = {
  tenant: { name: "Salón Luna" },
  invoice: {
    series: "T",
    number: "000001",
    issueDate: "2026-10-31T23:30:00.000Z",
    recipientName: "Cliente de mostrador",
    subtotalCents: 2804,
    totalCents: 3000,
    currency: "EUR",
  },
  lines: [{ description: "Corte", quantity: 1, unitPriceCents: 2804, taxRate: 7, totalCents: 3000 }],
  taxBreakdown: [{ rate: 7, baseCents: 2804, taxCents: 196 }],
  taxLabel: "IGIC",
  timezone: "Atlantic/Canary",
};

const rectifying: InvoicePdfInput = {
  tenant,
  invoice: {
    series: "R",
    number: "2026-000002",
    issueDate: "2026-11-02T09:00:00.000Z",
    recipientName: "Ana López García",
    recipientTaxId: "12345678Z",
    subtotalCents: -2479,
    totalCents: -3000,
    currency: "EUR",
    notes: "Rectificación de A2026-000012: la clienta devolvió el servicio\nAnulada el 03/11/2026",
  },
  lines: [{ description: "Corte y peinado", quantity: -1, unitPriceCents: 2479, taxRate: 21, totalCents: -3000 }],
  taxBreakdown: [{ rate: 21, baseCents: -2479, taxCents: -521 }],
  rectifies: { series: "A", number: "2026-000012", issueDate: "2026-10-31T10:00:00.000Z" },
};

const rectifyingBare: InvoicePdfInput = {
  ...rectifying,
  invoice: { ...rectifying.invoice, notes: "Error en el precio" },
  rectifies: null,
};

const CASES: Array<[string, InvoicePdfInput, string | undefined]> = [
  ["a full invoice, cancelled, with discounts and a fiscal reference", full, "https://example.test/qr?nif=B12345674"],
  ["a simplified invoice in the Canaries", simplified, undefined],
  ["a rectifying invoice that names the original and the reason", rectifying, undefined],
  ["a rectifying invoice with only a free note", rectifyingBare, undefined],
];

/** The texts a plain PDF draws, in order: every "(…) Tj" of its page streams. */
function pdfTexts(pdf: Buffer): string[] {
  return [...pdf.toString("latin1").matchAll(/\((?:\\.|[^\\)])*\)\s*Tj/g)].map((m) => m[0]);
}

describe("invoice PDF, word by word", () => {
  for (const [name, input, qr] of CASES) {
    it(`${name}: the content`, () => {
      expect(buildInvoiceDocument(input)).toMatchSnapshot();
    });
    it(`${name}: the HTML that Chromium prints`, () => {
      expect(renderInvoiceHtml(buildInvoiceDocument(input), qr ? "data:image/png;base64,QR" : undefined)).toMatchSnapshot();
    });
    it(`${name}: the plain PDF`, () => {
      const pdf = renderPlainInvoicePdf(buildInvoiceDocument(input), qr);
      expect(pdfTexts(pdf)).toMatchSnapshot();
      expect(createHash("sha256").update(pdf).digest("hex")).toMatchSnapshot();
    });
  }

  it("a plain PDF of several pages says so on each", () => {
    const many = {
      ...full,
      lines: Array.from({ length: 70 }, (_, i) => ({ ...full.lines[0], description: `Servicio ${i + 1}` })),
    };
    const texts = pdfTexts(renderPlainInvoicePdf(buildInvoiceDocument(many)));
    expect(texts.filter((t) => /gina|continuaci/.test(t))).toMatchSnapshot();
  });

  it("a line's discount, in each of its forms", () => {
    const line = { unitPriceCents: 1000, quantity: 1 };
    expect([
      discountLabel(10, 0, line),
      discountLabel(12.5, 0, line),
      discountLabel(25, 250, line),
      discountLabel(50, 200, line, "EUR", { cents: 300, code: "VERANO10" }),
      discountLabel(60, 200, line, "EUR", { cents: 300, code: "VERANO10" }),
      discountLabel(60, 200, line),
      discountLabel(30, 0, line, "EUR", { cents: 300, code: "VERANO10" }),
    ]).toMatchSnapshot();
  });
});

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "no es una fecha",
  -5,
  0,
  1000.12345,
  1e12,
  true,
  [],
  [{}],
  {},
];

function messagesOf(cls: new () => object): string[] {
  const fields = [
    ...new Set(
      getMetadataStorage()
        .getTargetValidationMetadatas(cls, "", false, false)
        .map((m) => m.propertyName),
    ),
  ];
  const found = new Set<string>();
  const collect = (errors: ValidationError[]) => {
    for (const e of errors) {
      for (const message of Object.values(e.constraints ?? {})) found.add(message);
      collect(e.children ?? []);
    }
  };
  for (const junk of JUNK) {
    const payload = Object.fromEntries(fields.map((f) => [f, junk]));
    collect(validateSync(plainToInstance(cls, payload) as object));
  }
  return [...found].sort();
}

describe("invoice forms, message by message", () => {
  const classes = Object.entries({ ...invoiceDtos, ...emailDtos }).filter(
    ([name, value]) => typeof value === "function" && /Dto$/.test(name),
  ) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.length).toBeGreaterThan(5);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }
});
