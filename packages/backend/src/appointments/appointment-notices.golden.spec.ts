/**
 * What the bell of the panel says about an appointment, word by word: the
 * in-app notices a client, the professional and the salon's owner and admins
 * get when an appointment is completed, cancelled, moved, confirmed or marked
 * as a no-show.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/notice.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon or its client reads.
 * Make it on purpose (`jest -u`) and read the diff.
 */
import { AppointmentsService } from "./appointments.service";

interface Notice {
  to: string;
  type: string;
  title: string;
  message: string;
}

/** The service with only what the notices need; every other channel is off. */
function harness() {
  const notices: Notice[] = [];
  const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };
  const self = {
    // The services as booked: these have none kept, so their own name stays.
    forNotice: async (appointment: unknown) => appointment,
    logger: quiet,
    notificationsService: {
      create: async (dto: { clientId?: string; userId?: string; type: string; title: string; message: string }) => {
        notices.push({
          to: dto.clientId ? "client" : (dto.userId as string),
          type: dto.type,
          title: dto.title,
          message: dto.message,
        });
      },
      // No email, SMS or WhatsApp here: only the bell.
      shouldSendNotification: async () => false,
      shouldSendNotificationForUser: async () => true,
    },
    prisma: { user: { findMany: async () => [{ id: "owner" }] } },
  };
  const call = async (method: string, ...args: unknown[]) => {
    const fn = (AppointmentsService.prototype as unknown as Record<string, (...a: unknown[]) => Promise<void>>)[method];
    await fn.apply(self, args);
    return notices;
  };
  return { call };
}

const FULL = {
  id: "appt-1",
  tenantId: "tenant-1",
  clientId: "client-1",
  serviceId: "service-1",
  professionalId: "pro-1",
  scheduledDate: new Date("2026-03-05T00:00:00.000Z"),
  scheduledTime: "10:30",
  client: { firstName: "Lucía", lastName: "Pérez" },
  professional: { firstName: "Marta", lastName: "Gil", userId: "professional" },
  service: { name: "Corte y peinado" },
  tenant: { name: "Salón Aurora", slug: "salon-aurora" },
};

/** The same appointment with nothing to name: the fallback words show. */
const BARE = {
  id: "appt-2",
  tenantId: "tenant-1",
  clientId: null,
  serviceId: "service-1",
  professionalId: "pro-1",
  scheduledDate: new Date("2026-12-31T00:00:00.000Z"),
  scheduledTime: "09:00",
  client: null,
  professional: null,
  service: null,
  tenant: null,
};

/** A client and a professional with names, a service without one. */
const NO_SERVICE = { ...FULL, id: "appt-3", service: null };

describe("the in-app notices of an appointment, word by word", () => {
  it("completed", async () => {
    expect(await harness().call("sendAppointmentCompletedNotifications", FULL)).toMatchSnapshot("full");
    expect(await harness().call("sendAppointmentCompletedNotifications", NO_SERVICE)).toMatchSnapshot("no service");
    expect(await harness().call("sendAppointmentCompletedNotifications", BARE)).toMatchSnapshot("bare");
  });

  it("cancelled, with and without a reason", async () => {
    expect(await harness().call("sendAppointmentCancelledNotifications", FULL)).toMatchSnapshot("no reason");
    expect(
      await harness().call("sendAppointmentCancelledNotifications", FULL, "La profesional está de baja"),
    ).toMatchSnapshot("with a reason");
    expect(await harness().call("sendAppointmentCancelledNotifications", NO_SERVICE, "Motivo {raro} $1")).toMatchSnapshot(
      "no service, odd reason",
    );
    expect(await harness().call("sendAppointmentCancelledNotifications", BARE)).toMatchSnapshot("bare");
  });

  it("moved to another day or time", async () => {
    const oldDate = new Date("2026-03-02T00:00:00.000Z");
    expect(
      await harness().call("sendAppointmentRescheduledNotifications", FULL, oldDate, "17:00"),
    ).toMatchSnapshot("full");
    expect(
      await harness().call("sendAppointmentRescheduledNotifications", NO_SERVICE, oldDate, "17:00"),
    ).toMatchSnapshot("no service");
    expect(
      await harness().call("sendAppointmentRescheduledNotifications", BARE, oldDate, "17:00"),
    ).toMatchSnapshot("bare");
  });

  it("no-show", async () => {
    expect(await harness().call("sendAppointmentNoShowNotifications", FULL)).toMatchSnapshot("full");
    expect(await harness().call("sendAppointmentNoShowNotifications", NO_SERVICE)).toMatchSnapshot("no service");
    expect(await harness().call("sendAppointmentNoShowNotifications", BARE)).toMatchSnapshot("bare");
  });

  it("confirmed", async () => {
    expect(await harness().call("sendAppointmentConfirmedNotifications", FULL)).toMatchSnapshot("full");
    expect(await harness().call("sendAppointmentConfirmedNotifications", NO_SERVICE)).toMatchSnapshot("no service");
    expect(await harness().call("sendAppointmentConfirmedNotifications", BARE)).toMatchSnapshot("bare");
  });

  it("every case above wrote the notices it should", async () => {
    // Guards the harness: a method that throws inside its own try/catch
    // would write nothing and leave an empty snapshot.
    const to = async (method: string, ...args: unknown[]) =>
      (await harness().call(method, ...args)).map((n) => n.to);
    const all = ["client", "professional", "owner"];
    expect(await to("sendAppointmentCompletedNotifications", FULL)).toEqual(all);
    expect(await to("sendAppointmentCancelledNotifications", FULL, "x")).toEqual(all);
    expect(await to("sendAppointmentRescheduledNotifications", FULL, new Date("2026-03-02T00:00:00.000Z"), "17:00")).toEqual(all);
    expect(await to("sendAppointmentNoShowNotifications", FULL)).toEqual(["professional", "owner"]);
    expect(await to("sendAppointmentConfirmedNotifications", FULL)).toEqual(all);
  });
});
