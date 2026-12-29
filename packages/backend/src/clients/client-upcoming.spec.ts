import { NotFoundException } from "@nestjs/common";
import { ClientsService } from "./clients.service";

/** Deleting a client said nothing of the appointment she had next week. */
describe("what she still has booked, before deleting her", () => {
  const day = (offset: number) => {
    const d = new Date(Date.now() + offset * 864e5);
    return new Date(`${d.toISOString().slice(0, 10)}T00:00:00.000Z`);
  };
  const visit = (id: string, offset: number, over = {}) => ({
    id,
    scheduledDate: day(offset),
    scheduledTime: "10:00",
    serviceName: null,
    service: { name: "Corte" },
    professional: { firstName: "Ana", lastName: "Ruiz" },
    ...over,
  });
  const salon = (rows: any[], client: any = { id: "c1", tenant: { timezone: "Europe/Madrid" } }) => {
    const prisma: any = {
      client: { findFirst: jest.fn(async () => client) },
      appointment: { findMany: jest.fn(async () => rows) },
    };
    return { prisma, service: new (ClientsService as any)(prisma) as ClientsService };
  };

  it("how many, and the next five with their day, time, service and professional", async () => {
    const { service, prisma } = salon([2, 3, 4, 5, 6, 7].map((n) => visit(`a${n}`, n)));
    const out = await service.upcomingAppointments("t1", "c1");
    expect(out.total).toBe(6);
    expect(out.appointments).toHaveLength(5);
    expect(out.appointments[0]).toEqual({ id: "a2", date: day(2).toISOString().slice(0, 10), time: "10:00", serviceName: "Corte", professionalName: "Ana Ruiz" });
    expect(prisma.appointment.findMany.mock.calls[0][0].where).toMatchObject({ tenantId: "t1", clientId: "c1", status: { in: ["pending", "confirmed"] } });
  });

  it("one that has started is not ahead; another salon's client is not found", async () => {
    expect(await salon([visit("a0", -1)]).service.upcomingAppointments("t1", "c1")).toEqual({ total: 0, appointments: [] });
    await expect(salon([], null).service.upcomingAppointments("t2", "c1")).rejects.toBeInstanceOf(NotFoundException);
  });
});
