import { commissionShareOf, commissionShares } from "./commission-shares";

/** Who earns what of a visit done by several professionals (round 6, fault 2). */
const row = (professionalId: string | null, serviceName: string, servicePrice: number, extra = {}) => ({
  professionalId,
  serviceName,
  servicePrice,
  serviceDuration: 30,
  type: "active",
  status: "completed",
  ...extra,
});
const visit = (services: any[], extra: Record<string, unknown> = {}) => ({
  professionalId: "ines",
  totalAmount: 6200,
  commissionPaid: false,
  services,
  commissionParts: [],
  ...extra,
});
const figures = (apt: any) => commissionShares(apt).map((s) => [s.professionalId, s.totalAmount, s.serviceName]);

describe("commissionShares", () => {
  it("each professional earns on the services they did", () => {
    expect(figures(visit([row("ines", "Color raíz", 42), row("pau", "Peinado", 20)]))).toEqual([
      ["ines", 4200, "Color raíz"],
      ["pau", 2000, "Peinado"],
    ]);
  });

  it("a visit of one professional stays whole, a service with nobody named included", () => {
    expect(figures(visit([row("ines", "Color raíz", 42), row(null, "Peinado", 20)]))).toEqual([["ines", 6200, null]]);
    expect(figures(visit([]))).toEqual([["ines", 6200, null]]);
  });

  it("a discount is shared too, and the cents add up", () => {
    const shares = commissionShares(visit([row("ines", "A", 10), row("pau", "B", 10), row("vega", "C", 10)], { totalAmount: 1000 }));
    expect(shares.reduce((s, x) => s + x.totalAmount, 0)).toBe(1000);
    expect(shares.map((x) => x.professionalId)).toEqual(["ines", "pau", "vega"]);
  });

  it("neither cancelled services nor processing time earn", () => {
    const rows = [
      row("ines", "Color raíz", 42),
      row("pau", "Espera", 0, { type: "processing" }),
      row("pau", "Peinado", 20, { status: "cancelled" }),
    ];
    expect(figures(visit(rows, { totalAmount: 4200 }))).toEqual([["ines", 4200, null]]);
  });

  it("a visit paid out whole before the parts existed stays whole", () => {
    const rows = [row("ines", "Color raíz", 42), row("pau", "Peinado", 20)];
    const old = visit(rows, { commissionPaid: true });
    expect(figures(old)).toEqual([["ines", 6200, null]]);
    expect(commissionShareOf(old, "pau")).toBeNull();
    // Paid after: the others' parts were written with it.
    const parts = [{ id: "part", professionalId: "pau", commissionRate: null, commissionAmount: null, commissionPaid: false }];
    expect(commissionShareOf(visit(rows, { commissionPaid: true, commissionParts: parts }), "pau")?.totalAmount).toBe(2000);
  });
});
