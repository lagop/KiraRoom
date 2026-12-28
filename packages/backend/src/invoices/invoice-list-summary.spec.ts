import "reflect-metadata";
import { InvoiceService } from "./invoices.service";
import { InvoicesController } from "./invoices.controller";

/** The invoice list's total, and the warning before repeating an invoice by hand. */

const service = (invoice: Record<string, unknown>) => new InvoiceService({ invoice } as any, {} as any, {} as any);
const group = (status: string, count: number, totalCents: number | null) => ({
  status,
  _count: { _all: count },
  _sum: { totalCents },
});

describe("GET /invoices/summary", () => {
  it("adds up what the list's filters match, whatever the page, without the cancelled ones", async () => {
    const groupBy = jest.fn(async (_args: any) => [
      group("issued", 3, 9_000),
      group("paid", 1, -1_000),
      group("cancelled", 2, 7_000),
    ]);
    const findMany = jest.fn(async (_args: any) => []);
    const svc = service({ groupBy, findMany });
    const filters = { q: "Ana", dateFrom: "2027-01-01", dateTo: "2027-01-31", page: 3 };
    await expect(svc.summary("t1", filters)).resolves.toEqual({ count: 6, cancelledCount: 2, totalCents: 8_000 });
    await svc.list("t1", filters);
    expect(groupBy.mock.calls[0][0].where).toEqual(findMany.mock.calls[0][0].where);
    expect(groupBy.mock.calls[0][0].where.tenantId).toBe("t1");
  });

  it("adds the cancelled ones when they are what was asked for", async () => {
    const svc = service({ groupBy: async () => [group("cancelled", 2, 7_000)] });
    await expect(svc.summary("t1", { status: "cancelled" })).resolves.toEqual({
      count: 2,
      cancelledCount: 2,
      totalCents: 7_000,
    });
  });

  it("nothing found is zero", async () => {
    await expect(service({ groupBy: async () => [] }).summary("t1", {})).resolves.toEqual({
      count: 0,
      cancelledCount: 0,
      totalCents: 0,
    });
  });
});

describe("GET /invoices/similar", () => {
  it("live invoices of the last month, same total, by record, NIF or name", async () => {
    const findMany = jest.fn(async (_args: any) => []);
    await service({ findMany }).similar("t1", {
      recipientId: "c1",
      recipientName: " Ana López ",
      recipientTaxId: "12345678-z",
      totalCents: 3_000,
    });
    const { where, select } = findMany.mock.calls[0][0];
    expect(where).toMatchObject({ tenantId: "t1", status: { not: "cancelled" }, totalCents: 3_000 });
    expect(where.OR).toEqual([
      { recipientId: "c1" },
      { recipientTaxId: { equals: "12345678z", mode: "insensitive" } },
      { recipientName: { equals: "Ana López", mode: "insensitive" } },
    ]);
    const days = (Date.now() - where.issueDate.gte.getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
    expect(select.recipientTaxId).toBeUndefined();
  });

  it("with nobody to look for, or nothing to pay, asks nothing", async () => {
    const findMany = jest.fn();
    const svc = service({ findMany });
    await expect(svc.similar("t1", { recipientName: "  ", totalCents: 3_000 })).resolves.toEqual([]);
    await expect(svc.similar("t1", { recipientName: "Ana", totalCents: 0 })).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});

it("both are declared before :id, for the owner and the admins", () => {
  const proto = InvoicesController.prototype as any;
  const names = Object.getOwnPropertyNames(proto);
  const byId = names.findIndex((n) => Reflect.getMetadata("path", proto[n]) === ":id");
  for (const name of ["summary", "similar"]) {
    expect(names.indexOf(name)).toBeGreaterThan(-1);
    expect(names.indexOf(name)).toBeLessThan(byId);
    expect(Reflect.getMetadata("roles", proto[name])).toEqual(Reflect.getMetadata("roles", proto.list));
  }
});
