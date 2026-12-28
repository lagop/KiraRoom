import { ValidationPipe } from "@nestjs/common";
import { ImportService } from "./import.service";
import { matchByName, parseTime } from "./columns";

/**
 * Upcoming appointments from the salon's previous program. Moving to
 * KiraRoom meant typing the whole agenda in again; now the export is
 * imported, matched to the salon's services, professionals and clients,
 * with no confirmation sent to anyone.
 */

const DAY = 86_400_000;
/** dd/mm/yyyy, `offset` days from today. */
function day(offset: number): string {
  const d = new Date(Date.now() + offset * DAY);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
}
const iso = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

function prisma({
  clients = [] as any[],
  professionals = [
    { id: "p-carmen", firstName: "Carmen", lastName: "Sánchez" },
    { id: "p-ana", firstName: "Ana", lastName: "Martínez" },
  ],
  booked = [] as any[],
  locationLinks = [] as any[],
} = {}) {
  let n = 0;
  let clientsMade = 0;
  return {
    tenant: { findUnique: jest.fn(async () => ({ country: "ES", timezone: "Europe/Madrid" })) },
    professionalLocation: { findMany: jest.fn(async () => locationLinks) },
    service: {
      findMany: jest.fn(async () => [
        { id: "s-corte", name: "Corte mujer", duration: 45, price: 25, currency: "EUR" },
        { id: "s-mani", name: "Manicura semipermanente", duration: 60, price: 22, currency: "EUR" },
      ]),
    },
    professional: { findMany: jest.fn(async () => professionals) },
    client: {
      findMany: jest.fn(async () => clients),
      create: jest.fn(async () => ({ id: `c-new-${++clientsMade}` })),
      update: jest.fn(async () => ({})),
    },
    appointment: {
      findMany: jest.fn(async () => booked),
      create: jest.fn(async ({ data }: any) => ({ id: `a-${++n}`, ...data })),
    },
    importJob: { create: jest.fn(async () => ({ id: "job1" })) },
  } as any;
}

const HEADER = "Fecha;Hora;Cliente;Teléfono;Servicio;Profesional;Estado\n";

describe("appointment import", () => {
  it("imports future appointments matched to services, professionals and clients", async () => {
    const p = prisma({ clients: [{ id: "c-lucia", firstName: "Lucía", lastName: "Pérez", email: null, phone: "+34600112233" }] });
    const csv =
      HEADER +
      `${day(3)};10:30;Lucía Pérez Gil;600 11 22 33;Corte mujer;Carmen;Confirmada\n` + // client by phone
      `${day(4)};17.00;Begoña Núñez;611 22 33 44;manicura;Ana Martínez;\n`; // new client; "manicura" is the only match
    const out: any = await new ImportService(p).commitAppointments("t1", csv, "agenda.csv");

    expect(out).toMatchObject({ createdRows: 2, errorRows: 0, newClients: 1 });
    const [first, second] = p.appointment.create.mock.calls.map((c: any) => c[0].data);
    expect(first).toMatchObject({
      clientId: "c-lucia",
      serviceId: "s-corte",
      professionalId: "p-carmen",
      scheduledTime: "10:30",
      duration: 45,
      endTime: "11:15",
      status: "confirmed",
      source: "staff",
      reminder24hSent: false,
    });
    expect(first.scheduledDate.toISOString().slice(0, 10)).toBe(iso(3));
    expect(first.startTime).toBeInstanceOf(Date);
    expect(second).toMatchObject({ clientId: "c-new-1", serviceId: "s-mani", professionalId: "p-ana", scheduledTime: "17:00" });
    expect(p.client.create.mock.calls[0][0].data).toMatchObject({ firstName: "Begoña", lastName: "Núñez", phone: "+34611223344" });
  });

  it("leaves out appointments already past or cancelled", async () => {
    const csv =
      HEADER +
      `${day(-2)};10:00;Ana López;600000001;Corte mujer;Carmen;\n` +
      `${day(2)};10:00;Ana López;600000001;Corte mujer;Carmen;Cancelada\n` +
      `${day(2)};11:00;Ana López;600000001;Corte mujer;Carmen;No show\n`;
    const p = prisma();
    const out: any = await new ImportService(p).dryRunAppointments("t1", csv, "agenda.csv");
    expect(out.stats).toMatchObject({ totalRows: 3, okCount: 0, skipCount: 3, invalidCount: 0 });
    expect(out.preview.map((r: any) => r.note)).toEqual([
      "Ya ha pasado",
      "Cancelada en el otro programa",
      "Cancelada en el otro programa",
    ]);
  });

  it("says which service or professional does not match", async () => {
    const csv =
      HEADER +
      `${day(2)};10:00;Ana López;600000001;Tinte raíz;Carmen;\n` +
      `${day(2)};11:00;Ana López;600000001;Corte mujer;Rocío;\n` +
      `${day(2)};12:00;Ana López;600000001;Corte mujer;;\n`;
    const out: any = await new ImportService(prisma()).dryRunAppointments("t1", csv, "agenda.csv");
    expect(out.stats.invalidCount).toBe(3);
    expect(out.preview[0].errors[0].msg).toMatch(/"Tinte raíz" no coincide con ningún servicio/);
    expect(out.preview[1].errors[0].msg).toMatch(/"Rocío" no coincide con ningún profesional/);
    expect(out.preview[2].errors[0].msg).toBe("Falta el profesional");
  });

  it("says when a name could be more than one", async () => {
    const p = prisma({
      professionals: [
        { id: "p1", firstName: "Carmen", lastName: "Sánchez" },
        { id: "p2", firstName: "Carmen", lastName: "Ruiz" },
      ],
    });
    const out: any = await new ImportService(p).dryRunAppointments(
      "t1",
      HEADER + `${day(2)};10:00;Ana López;600000001;Corte mujer;Carmen;\n`,
      "agenda.csv",
    );
    expect(out.preview[0].errors[0].msg).toBe('"Carmen" puede ser varios (Carmen Sánchez, Carmen Ruiz): pon el nombre completo en el archivo');
  });

  // The onboarding wizard lets apellidos be left blank (stored as "").
  it("matches a professional with no apellidos by first name, and names her without a trailing space", async () => {
    const p = prisma({
      professionals: [
        { id: "p-ana", firstName: "Ana", lastName: "" },
        { id: "p-carmen", firstName: "Carmen", lastName: "Sánchez" },
      ],
    });
    const out: any = await new ImportService(p).dryRunAppointments(
      "t1",
      HEADER + `${day(2)};10:00;Lucía López;600000001;Corte mujer;ana;\n`,
      "agenda.csv",
    );
    expect(out.preview[0].errors).toEqual([]);
    expect(out.preview[0].data.professional).toBe("Ana");
  });

  it("needs no professional column when the salon has only one", async () => {
    const p = prisma({ professionals: [{ id: "p-only", firstName: "Marta", lastName: "Gil" }] });
    const out: any = await new ImportService(p).commitAppointments(
      "t1",
      `Fecha y hora,Cliente,Servicio\n${day(5)} 09:15,Ana López,Corte mujer\n`,
      "agenda.csv",
    );
    expect(out.createdRows).toBe(1);
    expect(p.appointment.create.mock.calls[0][0].data).toMatchObject({ professionalId: "p-only", scheduledTime: "09:15" });
  });

  it("does not import the same file twice", async () => {
    const booked = [
      { clientId: "c-ana", professionalId: "p-carmen", scheduledDate: new Date(`${iso(2)}T00:00:00Z`), scheduledTime: "10:00" },
    ];
    const p = prisma({ clients: [{ id: "c-ana", firstName: "Ana", lastName: "López", email: null, phone: "+34600000001" }], booked });
    const csv = HEADER + `${day(2)};10:00;Ana López;600000001;Corte mujer;Carmen;\n` + `${day(2)};10:00;Ana López;600000001;Corte mujer;Carmen;\n`;
    const out: any = await new ImportService(p).commitAppointments("t1", csv, "agenda.csv");
    expect(out).toMatchObject({ createdRows: 0, skippedRows: 2 });
    expect(p.appointment.create).not.toHaveBeenCalled();
  });

  it("creates a new client once for all their appointments", async () => {
    const p = prisma();
    const csv = HEADER + `${day(2)};10:00;Eva Sanz;;Corte mujer;Carmen;\n` + `${day(9)};10:00;Eva Sanz;;Corte mujer;Carmen;\n`;
    const dry: any = await new ImportService(p).dryRunAppointments("t1", csv, "agenda.csv");
    expect(dry.newClients).toBe(1);
    expect(dry.preview.map((r: any) => r.note)).toEqual(["Cliente nuevo", undefined]);
    const out: any = await new ImportService(p).commitAppointments("t1", csv, "agenda.csv");
    expect(p.client.create).toHaveBeenCalledTimes(1);
    expect(out.createdRows).toBe(2);
  });

  it("matches a client by name only when the row has neither phone nor email", async () => {
    const ana = { id: "c-ana", firstName: "Ana", lastName: "López", email: null, phone: "+34600000001" };

    // Same name, another phone: someone else, a new client (not c-ana).
    const other = prisma({ clients: [ana] });
    await new ImportService(other).commitAppointments(
      "t1",
      HEADER + `${day(2)};10:00;Ana López;699 99 99 99;Corte mujer;Carmen;\n`,
      "agenda.csv",
    );
    expect(other.client.create).toHaveBeenCalledTimes(1);
    expect(other.client.create.mock.calls[0][0].data).toMatchObject({ phone: "+34699999999" });
    expect(other.appointment.create.mock.calls[0][0].data.clientId).toBe("c-new-1");

    // Same name, another email: also someone else.
    const byEmail = prisma({ clients: [ana] });
    await new ImportService(byEmail).commitAppointments(
      "t1",
      "Fecha;Hora;Cliente;Email;Servicio;Profesional\n" + `${day(2)};10:00;Ana López;otra.ana@x.test;Corte mujer;Carmen\n`,
      "agenda.csv",
    );
    expect(byEmail.appointment.create.mock.calls[0][0].data.clientId).toBe("c-new-1");

    // No contact at all: the only Ana López the salon has.
    const noContact = prisma({ clients: [ana] });
    await new ImportService(noContact).commitAppointments(
      "t1",
      HEADER + `${day(2)};10:00;Ana López;;Corte mujer;Carmen;\n`,
      "agenda.csv",
    );
    expect(noContact.client.create).not.toHaveBeenCalled();
    expect(noContact.appointment.create.mock.calls[0][0].data.clientId).toBe("c-ana");
  });

  it("joins the client imported by name only, whose notes were lost to a second record, and gives her the phone", async () => {
    const rosa = { id: "c-rosa", firstName: "Rosa", lastName: "Gil", email: null, phone: null };
    const csv = HEADER + `${day(2)};10:00;Rosa Gil;611 22 33 44;Corte mujer;Carmen;\n${day(9)};10:00;Rosa Gil;611 22 33 44;Corte mujer;Carmen;\n`;
    const p = prisma({ clients: [rosa] });
    const out: any = await new ImportService(p).commitAppointments("t1", csv, "agenda.csv");
    expect(p.client.create).not.toHaveBeenCalled();
    expect(p.client.update).toHaveBeenCalledTimes(1);
    expect(p.client.update).toHaveBeenCalledWith({ where: { id: "c-rosa" }, data: { phone: "+34611223344" } });
    expect(p.appointment.create.mock.calls.map((c: any) => c[0].data.clientId)).toEqual(["c-rosa", "c-rosa"]);
    expect(out.preview[0].note).toMatch(/que no tenía teléfono ni email/);

    // Two of that name with neither: which one, nobody can say.
    const two = prisma({ clients: [rosa, { ...rosa, id: "c-otra" }] });
    await new ImportService(two).commitAppointments("t1", csv, "agenda.csv");
    expect(two.client.create).toHaveBeenCalledTimes(1);
    expect(two.client.update).not.toHaveBeenCalled();
  });

  it("the preview counts a new client once when her rows share a phone", async () => {
    const csv =
      HEADER + `${day(2)};10:00;Eva Sanz;611 22 33 44;Corte mujer;Carmen;\n` + `${day(9)};10:00;Eva Sanz Gil;611223344;Corte mujer;Carmen;\n`;
    const dry: any = await new ImportService(prisma()).dryRunAppointments("t1", csv, "agenda.csv");
    expect(dry.newClients).toBe(1);
  });

  it("marks the reminders as sent when the salon turns them off", async () => {
    const p = prisma();
    await new ImportService(p).commitAppointments(
      "t1",
      HEADER + `${day(2)};10:00;Ana López;600000001;Corte mujer;Carmen;\n`,
      "agenda.csv",
      { sendReminders: false },
    );
    expect(p.appointment.create.mock.calls[0][0].data).toMatchObject({ reminder24hSent: true, reminder1hSent: true });
  });

  it("keeps the file's own duration and price", async () => {
    const p = prisma();
    await new ImportService(p).commitAppointments(
      "t1",
      `Fecha,Hora,Cliente,Servicio,Profesional,Duración,Precio\n${day(2)},10:00,Ana López,Corte mujer,Carmen,1 h,30\n`,
      "agenda.csv",
    );
    const data = p.appointment.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ duration: 60, endTime: "11:00", totalAmount: 3000 });
    expect(Number(data.price)).toBe(30);
  });

  it("stores each appointment's location: the professional's, when it is unambiguous", async () => {
    // No booking wrote appointments.locationId; the multi-location report needs it.
    const p = prisma({
      locationLinks: [
        { professionalId: "p-carmen", locationId: "loc-centro", isPrimary: false },
        { professionalId: "p-ana", locationId: "loc-centro", isPrimary: false },
        { professionalId: "p-ana", locationId: "loc-norte", isPrimary: false },
      ],
    });
    await new ImportService(p).commitAppointments(
      "t1",
      HEADER + `${day(2)};10:00;Eva Sanz;600000001;Corte mujer;Carmen;\n` + `${day(2)};11:00;Eva Sanz;600000001;Corte mujer;Ana;\n`,
      "agenda.csv",
    );
    const [carmen, ana] = p.appointment.create.mock.calls.map((c: any) => c[0].data);
    expect(carmen.locationId).toBe("loc-centro");
    expect(ana.locationId).toBeNull(); // two locations, none primary
    expect(p.professionalLocation.findMany.mock.calls[0][0].where).toEqual({ location: { tenantId: "t1", isActive: true } });
  });

  it("sendReminders reaches the handler through the global ValidationPipe", async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true });
    const { ImportController } = await import("./import.controller");
    const bodyType = Reflect.getMetadata("design:paramtypes", ImportController.prototype, "commitAppointments")[1];
    const body = await pipe.transform({ csv: "a", sendReminders: false }, { type: "body", metatype: bodyType });
    expect(body).toMatchObject({ csv: "a", sendReminders: false });
  });
});

describe("parseTime", () => {
  it.each([
    ["10:30", "10:30"],
    ["9.15", "09:15"],
    ["10h30", "10:30"],
    ["10:30:00", "10:30"],
    ["5:00 PM", "17:00"],
    ["12:00 a. m.", "00:00"],
    ["10 h", "10:00"],
    ["25:00", undefined],
    ["mañana", undefined],
  ])("%s -> %s", (input, expected) => {
    expect(parseTime(input)).toBe(expected);
  });
});

describe("matchByName", () => {
  const pros = [
    { id: 1, names: ["Carmen Sánchez", "Carmen"] },
    { id: 2, names: ["Carmen Ruiz", "Carmen"] },
    { id: 3, names: ["Ana Martínez", "Ana"] },
  ];
  it("matches exactly, without accents or case", () => {
    expect(matchByName("carmen sanchez", pros, (p) => p.names)?.id).toBe(1);
  });
  it("refuses an ambiguous name", () => {
    expect(matchByName("Carmen", pros, (p) => p.names)).toBeNull();
  });
  it("accepts the only partial match", () => {
    expect(matchByName("Ana M.", pros, (p) => p.names)?.id).toBe(3);
  });
  it("matches by words in any order", () => {
    const services = [{ n: "Corte de Cabello Mujer" }, { n: "Corte de Cabello Hombre" }, { n: "Masaje Relajante" }, { n: "Masaje Deportivo" }];
    expect(matchByName("Corte mujer", services, (s) => [s.n])?.n).toBe("Corte de Cabello Mujer");
    expect(matchByName("Corte", services, (s) => [s.n])).toBeNull();
    expect(matchByName("Masaje", services, (s) => [s.n])).toBeNull();
  });
});

describe("appointment import: shared phones, US dates, partial service names (O7, O16)", () => {
  it("puts an appointment on the client with that phone only when the name fits", async () => {
    const p = prisma({ clients: [{ id: "c-lucia", firstName: "Lucía", lastName: "Pérez", email: null, phone: "+34600112233" }] });
    const csv =
      HEADER +
      `${day(3)};10:30;Carmen Pérez;600 11 22 33;Corte mujer;Carmen;\n` + // her mother, same phone
      `${day(3)};12:00;Lucía Pérez;600 11 22 33;Corte mujer;Carmen;\n`;
    const out: any = await new ImportService(p).commitAppointments("t1", csv, "agenda.csv");
    const [mother, lucia] = p.appointment.create.mock.calls.map((c: any) => c[0].data);
    expect(mother.clientId).toBe("c-new-1");
    expect(lucia.clientId).toBe("c-lucia");
    expect(out.preview[0].note).toMatch(/Cliente nuevo \(comparte teléfono con Lucía Pérez\)/);
  });

  it("reads a month/day file as such, and says so", async () => {
    // Every first number <= 12, some second ones > 12: month/day.
    const future = new Date(Date.now() + 40 * DAY);
    const y = future.getUTCFullYear() + 1;
    const csv = HEADER + `11/25/${y};10:30;Ana Ruiz;612345678;Corte mujer;Carmen;\n` + `03/04/${y};11:00;Eva Gil;622334455;Corte mujer;Carmen;\n`;
    const out: any = await new ImportService(prisma()).dryRunAppointments("t1", csv, "fresha.csv");
    expect(out.preview.map((r: any) => r.data.date)).toEqual([`${y}-11-25`, `${y}-03-04`]);
    expect(out.warnings[0]).toMatch(/mes\/día/);
  });

  it("keeps day/month when any first number is over 12, with no warning", async () => {
    const y = new Date().getUTCFullYear() + 1;
    const csv = HEADER + `25/11/${y};10:30;Ana Ruiz;612345678;Corte mujer;Carmen;\n` + `03/04/${y};11:00;Eva Gil;622334455;Corte mujer;Carmen;\n`;
    const out: any = await new ImportService(prisma()).dryRunAppointments("t1", csv, "agenda.csv");
    expect(out.preview.map((r: any) => r.data.date)).toEqual([`${y}-11-25`, `${y}-04-03`]);
    expect(out.warnings).toEqual([]);
  });

  it("flags a service matched only by part of its name", async () => {
    const csv = HEADER + `${day(3)};10:30;Ana Ruiz;612345678;manicura;Carmen;\n` + `${day(3)};12:00;Eva Gil;622334455;Corte mujer;Carmen;\n`;
    const out: any = await new ImportService(prisma()).dryRunAppointments("t1", csv, "agenda.csv");
    expect(out.preview[0].note).toMatch(/Unida a «Manicura semipermanente»/);
    expect(out.preview[1].note ?? "").not.toMatch(/Unida/);
  });
});
