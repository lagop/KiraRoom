import { buildInvoiceDocument, InvoicePdfInput } from "../../pdf/invoice-document";
import { renderInvoiceHtml } from "../../pdf/invoice-template";
import { renderPlainInvoicePdf } from "../../pdf/plain-pdf-writer";
import { exemptionNote, ZERO_RATE_TREATMENTS, zeroRateFitsRegime } from "./zero-rate";

describe("what an invoice says about its 0 % lines", () => {
  const note = (zeroRateTreatment: string | undefined, regime: "iva" | "igic" | "ipsi", rates = [0]) =>
    exemptionNote({ zeroRateTreatment }, regime, rates);

  it("names the exemption of the salon's own tax", () => {
    expect(note("E7", "igic")).toBe("Exención franquicia fiscal");
    expect(note("E1", "iva")).toContain("artículo 20 de la Ley 37/1992");
    expect(note("E1", "ipsi")).toContain("Ley 8/1991");
    expect(note("E1", "igic")).toContain("IGIC");
  });

  it("says nothing without a 0 % line, without an answer, or when it is not an exemption", () => {
    expect(note("E7", "igic", [7])).toBeNull();
    expect(note(undefined, "igic")).toBeNull();
    for (const other of ["none", "S1", "N1", "N2"]) expect(note(other, "iva")).toBeNull();
    expect(note("E7", "iva")).toBeNull();
  });

  it("has a text for every exemption each tax admits", () => {
    for (const regime of ["iva", "igic", "ipsi"] as const) {
      for (const code of ZERO_RATE_TREATMENTS.filter((c) => c.startsWith("E") && zeroRateFitsRegime(c, regime))) {
        expect(note(code, regime)).toMatch(/exen/i);
      }
    }
  });

  it("is printed by both PDF writers", () => {
    const input: InvoicePdfInput = {
      tenant: { name: "Salón Luna" },
      invoice: {
        series: "T", number: "000001", issueDate: "2026-12-26T00:00:00.000Z", recipientName: "Cliente final",
        subtotalCents: 2500, totalCents: 2500, currency: "EUR", exemptionNote: "Exención franquicia fiscal",
      },
      lines: [{ description: "Corte", quantity: 1, unitPriceCents: 2500, discountPct: 0, taxRate: 0, totalCents: 2500 }],
      taxBreakdown: [{ rate: 0, baseCents: 2500, taxCents: 0 }],
      taxLabel: "IGIC",
    };
    const doc = buildInvoiceDocument(input);
    expect(renderInvoiceHtml(doc)).toContain("Exención franquicia fiscal");
    // The plain writer's text is WinAnsi: "ó" is one byte.
    expect(renderPlainInvoicePdf(doc).toString("latin1")).toMatch(/Exenci.{1,4}n franquicia fiscal/);
  });
});
