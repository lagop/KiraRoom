import { ConflictException, NotFoundException } from "@nestjs/common";
import { AppointmentsService } from "./appointments.service";

/**
 * previewCancellation: what the agenda's cancel would do, nothing changed.
 * The copilot's cancellation card reads it before the salon approves. Same
 * reach as the cancel route (a professional, only her own appointments; the
 * session's salon only) and the same status table; the refund is what the
 * online payments' own refundForCancellation would give back.
 */

const TENANT = "tenant-preview";
const ME = { id: "prof-me", userId: "u-me" };
const COLLEAGUE = { id: "prof-other", userId: "u-other" };

function build(over: Record<string, unknown> = {}, refundable = 1500) {
  const appointment: any = {
    id: "apt-1",
    tenantId: TENANT,
    clientId: "client-1",
    serviceId: "svc-1",
    professionalId: COLLEAGUE.id,
    status: "confirmed",
    scheduledDate: new Date("2030-12-02T00:00:00.000Z"),
    scheduledTime: "12:00",
    duration: 30,
    amountPaid: 1500,
    onlinePaymentKind: null,
    paymentHoldUntil: null,
    depositPaid: false,
    serviceName: "Corte",
    client: { firstName: "Lucía", lastName: "Pérez", email: "lucia@example.test", phone: "+34600111222" },
    professional: { id: COLLEAGUE.id, firstName: "Bea" },
    tenant: { timezone: "Europe/Madrid" },
    services: [],
    ...over,
  };
  const prisma: any = {
    appointment: {
      findUnique: jest.fn(async ({ where }: any) =>
        where.id === appointment.id && where.tenantId === appointment.tenantId ? appointment : null,
      ),
      update: jest.fn(),
    },
    professional: {
      findFirst: jest.fn(async ({ where }: any) =>
        [ME, COLLEAGUE].find((p) => p.userId === where.userId && where.tenantId === TENANT) ?? null,
      ),
    },
  };
  const notifications = { shouldSendNotification: jest.fn(async () => true) };
  const onlinePayments = { refundableOnCancellation: jest.fn(async () => refundable), refundForCancellation: jest.fn() };
  const stub = {} as any;
  const service = new AppointmentsService(
    prisma,
    stub,
    notifications as any,
    stub,
    stub,
    stub,
    stub,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    onlinePayments as any,
  );
  return { service, prisma, onlinePayments };
}

const OWNER = { id: "u-owner", role: "owner", tenantId: TENANT };

describe("previewCancellation", () => {
  it("says what the cancel would refund, who is told and the wait list, and changes nothing", async () => {
    const { service, prisma, onlinePayments } = build();
    const p = await service.previewCancellation(OWNER, "apt-1");
    expect(p).toMatchObject({
      appointmentId: "apt-1",
      services: ["Corte"],
      day: "2030-12-02",
      time: "12:00",
      past: false,
      onlinePaidCents: 1500,
      refundCents: 1500,
      otherPaidCents: 0,
      // No SMS plan gate wired here: as the sender, SMS counts as allowed.
      notices: { email: true, sms: true, whatsapp: false },
      offeredToWaitList: true,
    });
    expect(onlinePayments.refundableOnCancellation).toHaveBeenCalledWith({ id: "apt-1", tenantId: TENANT });
    expect(onlinePayments.refundForCancellation).not.toHaveBeenCalled();
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });

  it("keeping the online payment (late cancellation) refunds nothing; what was paid at the till is told apart", async () => {
    const { service } = build({ amountPaid: 3500 }, 1500);
    const p = await service.previewCancellation(OWNER, "apt-1", { keepOnlinePayment: true });
    expect(p).toMatchObject({ onlinePaidCents: 1500, refundCents: 0, otherPaidCents: 2000 });
  });

  it("a past appointment can be cancelled, as in the agenda, but its slot goes to nobody", async () => {
    const { service } = build({ scheduledDate: new Date("2020-01-06T00:00:00.000Z") });
    const p = await service.previewCancellation(OWNER, "apt-1");
    expect(p).toMatchObject({ past: true, offeredToWaitList: false });
  });

  it("a professional cannot cancel a colleague's appointment: 404 as the cancel route", async () => {
    const { service } = build();
    await expect(service.previewCancellation({ id: ME.userId, role: "staff", tenantId: TENANT }, "apt-1")).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const mine = build({ professionalId: ME.id });
    await expect(mine.service.previewCancellation({ id: ME.userId, role: "staff", tenantId: TENANT }, "apt-1")).resolves.toMatchObject({
      appointmentId: "apt-1",
    });
  });

  it("another salon's appointment is not found", async () => {
    const { service } = build();
    await expect(service.previewCancellation({ ...OWNER, tenantId: "tenant-elsewhere" }, "apt-1")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("a completed, cancelled or no-show appointment is refused by the status table", async () => {
    for (const status of ["completed", "cancelled", "no_show"]) {
      const { service } = build({ status });
      await expect(service.previewCancellation(OWNER, "apt-1")).rejects.toBeInstanceOf(ConflictException);
    }
  });

  it("a test booking tells nobody and offers nothing", async () => {
    const { service } = build({ isTest: true });
    const p = await service.previewCancellation(OWNER, "apt-1");
    expect(p).toMatchObject({ notices: { email: false, sms: false, whatsapp: false }, offeredToWaitList: false });
  });
});
