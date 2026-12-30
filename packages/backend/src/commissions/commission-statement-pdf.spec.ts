import { renderCommissionStatementPdf, statementFilename, type CommissionStatement } from "./commission-statement-pdf";

const salon = { name: "Peluquería Nerea", timeZone: "Europe/Madrid", money: { locale: "es-ES", currency: "EUR" }, taxLabel: "IVA" };
const line = (over: Record<string, unknown> = {}) =>
  ({ id: "a1", date: new Date("2026-12-01T23:30:00Z"), clientName: "Marta Ruiz", serviceName: "Corte", amount: 2500,
    base: 2066, baseWithoutTax: true, commissionRate: 25, commissionAmount: 517, paid: false, ...over }) as any;
const statement = (over: Partial<CommissionStatement> = {}): CommissionStatement => ({
  professional: { name: "Nerea Gil", serviceRate: 25, productRate: 7.5 },
  period: { start: "2026-12-01", end: "2026-12-31" },
  lines: [line()],
  adjustments: [],
  payouts: [],
  totals: { sales: 2066, earned: 517, adjustments: 0, net: 517, paid: 0 },
  ...over,
});
/** The text of the PDF: uncompressed, WinAnsi. */
const textOf = (pdf: Buffer) =>
  pdf.toString("latin1").replace(/\x80/g, "€").replace(/\u00a0/g, " ").replace(/\\([()\\])/g, "$1");

describe("the commission statement's PDF", () => {
  it("says whose, which days, what each visit left and the totals", () => {
    const pdf = renderCommissionStatementPdf(statement(), salon);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    const text = textOf(pdf);
    for (const s of ["Peluquería Nerea", "Comisiones de Nerea Gil", "Del 01/12/2026 al 31/12/2026", "25 %", "7,5 %", "Marta Ruiz · Corte", "20,66 €", "5,17 €", "Pendiente", "Base sin IVA; cobrado 25,00 €"]) {
      expect(text).toContain(s);
    }
    // 23:30 UTC is already the next day in the salon.
    expect(text).toContain("(02/12/2026)");
    expect(text).not.toContain("Pagos del período");
  });

  it("lists adjustments and payouts, and names products", () => {
    const text = textOf(renderCommissionStatementPdf(statement({
      lines: [line({ kind: "product", serviceName: "Champú", baseWithoutTax: false, paid: true })],
      adjustments: [line({ source: "refund_adjustment", description: "Devolución T-12", commissionAmount: -200, paid: true })],
      payouts: [{ id: "p", createdAt: new Date("2026-12-20T10:00:00Z"), amountCents: 31700, upTo: "2026-12-19" } as any],
    }), salon));
    for (const s of ["Producto: Champú", "Pagada", "Devolución T-12", "-2,00 €", "Pago de lo pendiente hasta el 19/12/2026", "317,00 €"]) {
      expect(text).toContain(s);
    }
    expect(text).not.toContain("Base sin IVA");
  });

  it("a visit refunded after its commission was paid does not read «0,00 € × 25 %»", () => {
    const text = textOf(renderCommissionStatementPdf(statement({ lines: [line({ amount: 0, base: 0, refundedLater: true, paid: true })] }), salon));
    expect(text).toContain("Devuelta después de pagarla");
    expect(text).not.toContain("cobrado");
    expect(text).toContain("(5,17 €)");
  });

  it("shows the base it was paid on when it is known", () => {
    const text = textOf(renderCommissionStatementPdf(statement({ lines: [line({ amount: 2067, base: 2067, refundedLater: true, paid: true })] }), salon));
    expect(text).toContain("20,67 €");
    expect(text).toContain("Devuelta después de pagarla");
  });

  it("groups thousands as the screen", () => {
    expect(textOf(renderCommissionStatementPdf(statement({ totals: { sales: 130074, earned: 0, adjustments: 0, net: 0, paid: 0 } }), salon))).toContain("1.300,74 €");
  });

  it("runs onto more pages, the table's header repeated", () => {
    const text = textOf(renderCommissionStatementPdf(statement({ lines: Array.from({ length: 90 }, (_, i) => line({ clientName: `Clienta ${i}` })) }), salon));
    const pages = text.match(/\/Type \/Page /g)!.length;
    expect(pages).toBeGreaterThan(2);
    expect(text).toContain("Clienta 89");
    expect(text.match(/\(CONCEPTO\)/g)).toHaveLength(pages);
  });

  it("an empty period says so", () => {
    expect(textOf(renderCommissionStatementPdf(statement({ lines: [] }), salon))).toContain("Sin movimientos en este período.");
  });

  it("names the file without accents", () => {
    expect(statementFilename("Íñigo Peña", { start: "2026-12-01", end: "2026-12-31" })).toBe("comisiones_inigo-pena_2026-12-01_2026-12-31.pdf");
    expect(statementFilename("李", { start: "a", end: "b" })).toBe("comisiones_profesional_a_b.pdf");
  });
});
