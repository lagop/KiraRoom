import { AdminProfessionalsService } from "./professionals.service";
import { isPlaceholderEmail } from "../../common/placeholder-email";

/** "Añadir profesional" asked for surname and email; the wizard never did (round 5, 19). */
describe("a professional with only a first name", () => {
  it("is saved, each with a stand-in address of their own, and cannot be given access until there is a real one", async () => {
    const create = jest.fn(async ({ data }: any) => ({ id: "p1", ...data }));
    const prisma: any = {
      tenant: { findFirst: jest.fn(async () => ({ id: "t1" })) },
      user: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null), findMany: jest.fn(async () => []) },
      professional: { create, findFirst: jest.fn(async () => null), count: jest.fn(async () => 0) },
    };
    const service = new AdminProfessionalsService(prisma);
    const add = () => service.create({ tenantId: "t1", firstName: "Nerea", isActive: false } as any);
    const [a, b]: any[] = [await add(), await add()];
    expect(a).toMatchObject({ firstName: "Nerea", lastName: "" });
    expect(isPlaceholderEmail(a.email) && isPlaceholderEmail(b.email)).toBe(true);
    expect(a.email).not.toBe(b.email);

    prisma.professional.findFirst = jest.fn(async () => ({ ...a, isActive: true, user: null }));
    await expect(service.grantPanelAccess("t1", "p1", "una-clave-larga")).rejects.toThrow(/Pon un email/);
  });
});

describe("a professional's last day", () => {
  it("cannot be before the first", async () => {
    const service = new AdminProfessionalsService({} as any);
    await expect(
      service.create({ tenantId: "t1", firstName: "Nerea", hireDate: "2027-03-01", terminationDate: "2027-02-28" } as any),
    ).rejects.toThrow("El último día no puede ser anterior a la fecha de alta.");
  });
});
