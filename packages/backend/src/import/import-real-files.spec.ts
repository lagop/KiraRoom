import { ImportService } from "./import.service";
import { isTotalsRow, splitName } from "./columns";

/**
 * Files as salons really have them (round 5): surnames first with a comma,
 * title rows above the header, a total at the end, columns nobody asked for
 * and appointments that overlap. Fictitious data.
 */
function prisma() {
  return {
    client: { findMany: jest.fn(async () => []), create: jest.fn(async () => ({ id: "c-new" })), update: jest.fn() },
    service: {
      findMany: jest.fn(async () => [{ id: "s-corte", name: "Corte mujer", duration: 45, price: 25, currency: "EUR" }]),
    },
    professional: { findMany: jest.fn(async () => [{ id: "p-carmen", firstName: "Carmen", lastName: "Sánchez" }]) },
    professionalLocation: { findMany: jest.fn(async () => []) },
    appointment: { findMany: jest.fn(async () => []), create: jest.fn(async ({ data }: any) => ({ id: "a1", ...data })) },
    tenant: { findUnique: jest.fn(async () => ({ country: "ES", timezone: "Europe/Madrid" })) },
    importJob: { create: jest.fn(async () => ({ id: "job1" })) },
  } as any;
}

describe("a whole name in one cell", () => {
  it("surnames first with a comma, or the name first without one", () => {
    expect(splitName("GARCÍA MARTÍN, Inés")).toEqual({ firstName: "Inés", lastName: "GARCÍA MARTÍN" });
    expect(splitName("Inés García Martín")).toEqual({ firstName: "Inés", lastName: "García Martín" });
    expect(splitName("García,")).toEqual({ firstName: "García", lastName: "" });
    expect(splitName("")).toEqual({ firstName: "", lastName: "" });
  });

  it("a total is not a person; a person called Total with a phone is", () => {
    expect(isTotalsRow({ firstName: "TOTAL", lastName: "CLIENTES: 615" })).toBe(true);
    expect(isTotalsRow({ firstName: "Total", lastName: "Pérez" })).toBe(false);
    expect(isTotalsRow({ firstName: "Total", phone: "+34600112233" })).toBe(false);
  });
});

describe("a file with a title, a total and columns of its own", () => {
  const csv = [
    "Peluquería Goizalde - Clientas 2026;;;;",
    ";;;;",
    "Clienta;Móvil;Fecha nac.;Color de tinte;Vacía",
    "GARCÍA MARTÍN, Inés;600112233;12/05/1990;7.3;",
    "TOTAL CLIENTES: 1;;;;",
  ].join("\n");

  it("finds the header, reads her name and birthday, leaves the total out and says what is not imported", async () => {
    const out: any = await new ImportService(prisma()).dryRunClients("t1", csv, "clientes.csv");
    expect(out.stats).toMatchObject({ totalRows: 1, okCount: 1, invalidCount: 0 });
    expect(out.preview[0].data).toMatchObject({ firstName: "Inés", lastName: "GARCÍA MARTÍN", dateOfBirth: "1990-05-12" });
    const said = out.warnings.join("\n");
    expect(said).toContain("Color de tinte");
    expect(said).not.toContain("Vacía");
    expect(said).toMatch(/fila con el total/);
  });

  it("without a name column it says which columns it sees, instead of refusing every row", async () => {
    await expect(
      new ImportService(prisma()).dryRunClients("t1", "Ref,Tel\n12,600112233\n", "clientes.csv"),
    ).rejects.toThrow(/No encontramos la columna con el nombre.*Ref/s);
  });
});

describe("appointments at the same time", () => {
  it("are imported, and said", async () => {
    const day = new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10);
    const csv = `Fecha,Hora,Cliente,Teléfono,Servicio,Profesional\n${day},10:00,Ana Ruiz,600112233,Corte mujer,Carmen\n${day},10:15,Eva Gil,600112244,Corte mujer,Carmen\n${day},12:00,Sara Mas,600112255,Corte mujer,Carmen\n`;
    const out: any = await new ImportService(prisma()).dryRunAppointments("t1", csv, "citas.csv");
    expect(out.stats.invalidCount).toBe(0);
    expect(out.warnings.join("\n")).toMatch(/coinciden en hora.*: 1 \(filas 3\)/);
  });
});
