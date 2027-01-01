import { NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { CONSOLE_TENANT_SELECT } from "./console-tenant";
import { SetTenantOnlineBookingsDto } from "./dto/set-tenant-online-bookings.dto";
import { TENANT_ONLINE_BOOKINGS_AUDIT_ACTION, TenantOnlineBookingsController } from "./tenant-online-bookings.controller";

function setup(publicBookingsPerDay: number | null, exists = true) {
  const row: any = { id: "t1", slug: "aurora", publicBookingsPerDay, _count: { professionals: 10 } };
  const tenant = {
    findFirst: jest.fn(async ({ where }: any) => (exists && where.deletedAt === null ? { ...row } : null)),
    findUnique: jest.fn(async () => ({ ...row })),
    update: jest.fn(async ({ data }: any) => Object.assign(row, data)),
  };
  const prisma: any = {
    tenant,
    appointment: { findMany: jest.fn(async () => []) },
    $transaction: async (fn: any) => fn({ tenant }),
  };
  const auditLog: any = { record: jest.fn(async () => ({})) };
  const controller = new TenantOnlineBookingsController(prisma, auditLog);
  return { controller, tenant, auditLog, req: { user: { id: "owner-1", role: "saas_owner" } } };
}

describe("a salon's online bookings limit, from the console", () => {
  it("shows the automatic one, sets another and goes back; each change is recorded", async () => {
    const s = setup(null);
    await expect(s.controller.day("t1")).resolves.toMatchObject({ made: 0, limit: 300, automatic: 300, override: null, professionals: 10 });
    await expect(s.controller.setLimit(s.req, "t1", { perDay: 800 })).resolves.toMatchObject({ limit: 800, warnAt: 400, automatic: 300, override: 800 });
    await expect(s.controller.setLimit(s.req, "t1", { perDay: null })).resolves.toMatchObject({ limit: 300, override: null });
    expect(s.auditLog.record.mock.calls.map(([action, p]: any) => [action, p.actorId, p.metadata])).toEqual([
      [TENANT_ONLINE_BOOKINGS_AUDIT_ACTION, "owner-1", { slug: "aurora", from: null, to: 800 }],
      [TENANT_ONLINE_BOOKINGS_AUDIT_ACTION, "owner-1", { slug: "aurora", from: 800, to: null }],
    ]);
  });

  it("the same number again changes and records nothing", async () => {
    const s = setup(800);
    await s.controller.setLimit(s.req, "t1", { perDay: 800 });
    expect(s.tenant.update).not.toHaveBeenCalled();
    expect(s.auditLog.record).not.toHaveBeenCalled();
  });

  it("404s for a missing or deleted salon", async () => {
    const s = setup(null, false);
    await expect(s.controller.day("t9")).rejects.toBeInstanceOf(NotFoundException);
    await expect(s.controller.setLimit(s.req, "t9", { perDay: 20 })).rejects.toBeInstanceOf(NotFoundException);
  });

  it("a whole number between 10 and 5000, or null", () => {
    const errors = (body: any) => validateSync(plainToInstance(SetTenantOnlineBookingsDto, body)).length;
    for (const perDay of [10, 300, 5000, null]) expect(errors({ perDay })).toBe(0);
    for (const perDay of [9, 5001, 20.5, "300", undefined]) expect(errors({ perDay })).toBe(1);
  });
});

it("the console reads whether a salon is internal (its card always said it was a real one)", () => {
  expect(CONSOLE_TENANT_SELECT.isInternal).toBe(true);
});
