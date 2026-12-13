/**
 * What importing a salon's data answers with, word by word: why a file is
 * refused (empty, too long, an Excel that cannot be read), why a row of it is
 * left out (no name, a phone that is not one, a service the salon does not
 * have), the notes the preview puts beside a row ("Cliente nuevo", "Ya ha
 * pasado") and the notice about a file whose dates are month/day.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/dataimport.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * What an import writes into the database (a client's note about a shared
 * phone, "Importada de …" on an appointment) and the template files stay in
 * the code; they are held here as well.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import ExcelJS from "exceljs";
import { clientRowErrors, readClientRows, readServiceRows, serviceRowErrors, ClientRow, ServiceRow } from "./columns";
import { ImportController } from "./import.controller";
import { ImportService, dbErrorMessage } from "./import.service";
import { checkZip, readXlsxRows } from "./spreadsheet";

type Row = Record<string, any>;

/** What a call refuses with: the body of its exception. */
function said(err: unknown): unknown {
  const e = err as { getResponse?: () => unknown; message?: string };
  return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
}
async function answerOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
    return "nothing refused";
  } catch (err) {
    return said(err);
  }
}

/**
 * A database that holds nothing: every list is empty, every row missing,
 * every write does nothing. `over` says what a table answers instead (a
 * value, or a function of the query).
 */
function emptyDb(over: Record<string, Row> = {}): any {
  const db: any = new Proxy(
    {},
    {
      get(_target, table: string) {
        if (table === "then") return undefined;
        if (table === "$transaction") return async (fn: (tx: unknown) => unknown) => fn(db);
        return new Proxy(
          {},
          {
            get(_t, method: string) {
              const own = over[table]?.[method];
              if (typeof own === "function") return async (...args: unknown[]) => own(...args);
              if (own !== undefined) return async () => own;
              return async () =>
                method === "findMany"
                  ? []
                  : method === "count"
                    ? 0
                    : method.startsWith("find")
                      ? null
                      : method.endsWith("Many")
                        ? { count: 0 }
                        : { id: `${table}-new` };
            },
          },
        );
      },
    },
  );
  return db;
}

const T = "t1";

/** What the salon reads of an import: each row's verdict, the reasons, the notices. */
function shown(out: any) {
  return {
    rows: out.preview.map((p: Row) => [p.rowIndex, p.status, p.note ?? null, p.errors]),
    errors: out.errors.map((e: Row) => [e.row, e.fields]),
    warnings: out.warnings ?? "no warnings field",
    stats: out.stats,
  };
}

/** A prisma failure as it arrives. */
const failure = (code: string, target?: unknown) => Object.assign(new Error(`prisma ${code}`), { code, meta: { target } });

const csv = (...lines: string[]) => lines.join("\n");

async function xlsx(rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Hoja1");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("why a row of a client file is left out", () => {
  const row = (over: Partial<ClientRow>): ClientRow => ({ firstName: "María", lastName: "García", action: "insert", ...over });

  it("each rule, alone and together", () => {
    expect([
      ["nothing wrong", clientRowErrors(row({ phone: "+34612345678" }))],
      ["no name", clientRowErrors(row({ firstName: "", phone: "+34612345678" }))],
      ["no phone and no email", clientRowErrors(row({}))],
      ["an email that is not one", clientRowErrors(row({ email: "maria@" }))],
      ["a phone that is not one", clientRowErrors(row({ phone: "abc" }))],
      ["a birth date that could not be read", clientRowErrors(row({ phone: "+34612345678" }), "31/02/1990")],
      ["a birth date that was read", clientRowErrors(row({ phone: "+34612345678", dateOfBirth: "1990-05-12" }), "12/05/1990")],
      ["everything wrong", clientRowErrors(row({ firstName: "", email: "x", phone: "y" }), "ayer")],
    ]).toMatchSnapshot();
  });

  it("as read from a file", () => {
    const rows = readClientRows([
      { Nombre: "María", Apellidos: "García", Móvil: "612 345 678", Email: "", "Fecha de nacimiento": "12/05/1990" },
      { Nombre: "", Apellidos: "Sin Nombre", Móvil: "612000111", Email: "", "Fecha de nacimiento": "" },
      { Nombre: "Pedro", Apellidos: "Ruiz", Móvil: "", Email: "", "Fecha de nacimiento": "" },
      { Nombre: "Ana", Apellidos: "López", Móvil: "", Email: "no-es-email", "Fecha de nacimiento": "" },
      { Nombre: "Luis", Apellidos: "Pérez", Móvil: "12", Email: "", "Fecha de nacimiento": "" },
      { Nombre: "Eva", Apellidos: "Sanz", Móvil: "613000222", Email: "", "Fecha de nacimiento": "31/02/1990" },
    ]);
    const dates = ["12/05/1990", "", "", "", "", "31/02/1990"];
    expect(rows.map((r, i) => [r.firstName, clientRowErrors(r, dates[i])])).toMatchSnapshot();
  });
});

describe("why a row of a service file is left out", () => {
  const row = (over: Partial<ServiceRow>): ServiceRow => ({ name: "Corte", duration: 45, price: 25, category: "hair", ...over });
  const RAW = { duration: "45", price: "25" };

  it("each rule, alone and together", () => {
    expect([
      ["nothing wrong", serviceRowErrors(row({}), RAW)],
      ["free", serviceRowErrors(row({ price: 0 }), { duration: "45", price: "0" })],
      ["no name", serviceRowErrors(row({ name: "" }), RAW)],
      ["no duration", serviceRowErrors(row({ duration: undefined }), { duration: "", price: "25" })],
      ["a duration that could not be read", serviceRowErrors(row({ duration: undefined }), { duration: "un rato", price: "25" })],
      ["4 minutes", serviceRowErrors(row({ duration: 4 }), { duration: "4", price: "25" })],
      ["601 minutes", serviceRowErrors(row({ duration: 601 }), { duration: "601", price: "25" })],
      ["no price", serviceRowErrors(row({ price: undefined }), { duration: "45", price: "" })],
      ["a price that could not be read", serviceRowErrors(row({ price: undefined }), { duration: "45", price: "barato" })],
      ["a price below zero", serviceRowErrors(row({ price: -5 }), { duration: "45", price: "-5" })],
      ["everything wrong", serviceRowErrors(row({ name: "", duration: undefined, price: undefined }), { duration: "x", price: "y" })],
      ["everything missing", serviceRowErrors(row({ name: "", duration: undefined, price: undefined }), { duration: "", price: "" })],
    ]).toMatchSnapshot();
  });

  it("as read from a file", () => {
    const rows = readServiceRows([
      { Servicio: "Corte mujer", Duración: "45 min", Precio: "25" },
      { Servicio: "", Duración: "x", Precio: "y" },
      { Servicio: "Tinte", Duración: "", Precio: "" },
      { Servicio: "Mechas", Duración: "2", Precio: "-5" },
    ]);
    expect(rows.map(({ row: r, raw }) => [r.name, serviceRowErrors(r, raw)])).toMatchSnapshot();
  });
});

describe("a row the database did not take", () => {
  it("each failure, for each kind of file", () => {
    const failures: Array<[string, unknown]> = [
      ["the email is taken", failure("P2002", ["tenantId", "email"])],
      ["the email is taken, the target as text", failure("P2002", "Client_tenantId_Email_key")],
      ["something else is taken", failure("P2002", ["tenantId", "name"])],
      ["taken, nothing said about what", failure("P2002")],
      ["too long", failure("P2000")],
      ["a relation is gone", failure("P2003")],
      ["the row is gone", failure("P2025")],
      ["another code", failure("P1001")],
      ["not a prisma error", new Error("boom")],
      ["nothing at all", undefined],
    ];
    expect(
      failures.flatMap(([what, err]) =>
        (["client", "service", "appointment"] as const).map((kind) => [what, kind, dbErrorMessage(err, kind)]),
      ),
    ).toMatchSnapshot();
  });
});

describe("why a file is refused", () => {
  const svc = () => new ImportService(emptyDb());

  it("no file, an empty one, one too long", async () => {
    const controller = new ImportController(svc());
    const req = { user: { id: "u1", tenantId: T, role: "owner" } } as any;
    const long = csv("Nombre,Teléfono", ...Array.from({ length: 5001 }, (_v, i) => `Clienta ${i},6${String(i).padStart(8, "0")}`));
    expect([
      ["no file: clients", await answerOf(() => controller.dryRun(req, {} as any))],
      ["no file: clients, for real", await answerOf(() => controller.commit(req, { filename: "x.csv" } as any))],
      ["no file: services", await answerOf(() => controller.dryRunServices(req, { csv: "" } as any))],
      ["no file: services, for real", await answerOf(() => controller.commitServices(req, { xlsx: "" } as any))],
      ["no file: appointments", await answerOf(() => controller.dryRunAppointments(req, {} as any))],
      ["no file: appointments, for real", await answerOf(() => controller.commitAppointments(req, undefined as any))],
      ["spaces only", await answerOf(() => svc().dryRunClients(T, "   \n  ", "x.csv"))],
      ["an empty text", await answerOf(() => svc().dryRunServices(T, "", "x.csv"))],
      ["5001 rows", await answerOf(() => svc().dryRunClients(T, long, "x.csv"))],
      ["5001 rows of appointments", await answerOf(() => svc().commitAppointments(T, long, "x.csv"))],
    ]).toMatchSnapshot();
  });

  it("an Excel that cannot be read, is too big inside, is empty or too long", async () => {
    // An end-of-central-directory record that claims 65535 entries (ZIP64).
    const zip64 = Buffer.alloc(22);
    zip64.writeUInt32LE(0x06054b50, 0);
    zip64.writeUInt16LE(0xffff, 10);
    const tooMany = Buffer.alloc(22);
    tooMany.writeUInt32LE(0x06054b50, 0);
    tooMany.writeUInt16LE(2001, 10);
    const headerOnly = await xlsx([["Nombre", "Teléfono"]]);
    const long = await xlsx([["Nombre", "Teléfono"], ...Array.from({ length: 5001 }, (_v, i) => [`Clienta ${i}`, `6${String(i).padStart(8, "0")}`])]);
    expect([
      ["not a zip", await answerOf(() => readXlsxRows(Buffer.from("esto no es un Excel")))],
      ["not a zip, checked alone", await answerOf(() => checkZip(Buffer.from("esto no es un Excel")))],
      ["a zip that is not a workbook's", await answerOf(() => checkZip(Buffer.concat([zip64.subarray(0, 10), Buffer.from([1, 0]), zip64.subarray(12)])))],
      ["zip64", await answerOf(() => checkZip(zip64))],
      ["thousands of entries", await answerOf(() => checkZip(tooMany))],
      ["through the import: not a zip", await answerOf(() => svc().dryRunClients(T, { xlsx: Buffer.from("esto no es un Excel") }, "x.xlsx"))],
      ["through the import: too big", await answerOf(() => svc().dryRunServices(T, { xlsx: zip64 }, "x.xlsx"))],
      ["through the import: only a header", await answerOf(() => svc().dryRunClients(T, { xlsx: headerOnly }, "x.xlsx"))],
      ["through the import: 5001 rows", await answerOf(() => svc().dryRunAppointments(T, { xlsx: long }, "x.xlsx"))],
      ["5001 rows, read alone", await answerOf(() => readXlsxRows(long))],
    ]).toMatchSnapshot();
  });
});

describe("a client file, row by row", () => {
  const KNOWN = [
    { id: "c1", email: "marta@salon.example", phone: "+34699000111", firstName: "Marta", lastName: "Díaz" },
    { id: "c2", email: null, phone: "+34699000222", firstName: "Rosa", lastName: null },
  ];
  const FILE = csv(
    "Nombre,Apellidos,Teléfono,Email,Fecha de nacimiento,Notas,Acepta publicidad,action",
    "María,García,612 345 678,maria@example.com,12/05/1990,Prefiere las mañanas,sí,",
    ",Sin Nombre,612000111,,,,,",
    "Pedro,Ruiz,,,,,,",
    "Ana,López,,no-es-email,,,,",
    "Luis,Pérez,12,,,,,",
    "Eva,Sanz,613000222,,31/02/1990,,,",
    "Lucía,García,612345678,,,,,",
    "Carmen,Vega,614000333,,,,no,",
    "Sofía,Díaz,699000111,,,,No acepta,",
    "Marta,Díaz,699 000 111,,,Alergia al látex,no,update",
    "Rosa,,699000222,,,,no,",
    "Rosa,,699000222,,,,no,skip",
    "Nuria,Rey,615000444,,,,baja,skip",
    "Inés,Rosa,699000222,,,,,",
  );

  it("the preview", async () => {
    const out = await new ImportService(emptyDb({ client: { findMany: KNOWN } })).dryRunClients(T, FILE, "clientas.csv");
    expect(shown(out)).toMatchSnapshot();
  });

  it("the import, and what it writes about a shared phone", async () => {
    const written: unknown[] = [];
    const db = emptyDb({
      client: {
        findMany: KNOWN,
        create: (q: any) => {
          written.push([q.data.firstName, q.data.notes]);
          return { id: `new-${q.data.firstName}` };
        },
      },
    });
    const out = await new ImportService(db).commitClients(T, FILE, "clientas.csv", "u1");
    expect([shown(out), written]).toMatchSnapshot();
  });

  it("the database refuses the rows", async () => {
    const file = csv("Nombre,Teléfono,Email,action", "María,612345678,maria@example.com,", "Marta,699000111,,update");
    const out: unknown[] = [];
    for (const err of [failure("P2002", ["email"]), failure("P2002", ["phone"]), failure("P2000"), failure("P2025"), new Error("boom")]) {
      const throwing = () => {
        throw err;
      };
      const db = emptyDb({ client: { findMany: KNOWN, create: throwing, update: throwing } });
      out.push((await new ImportService(db).commitClients(T, file, "clientas.csv")).errors.map((e: Row) => [e.row, e.fields]));
    }
    expect(out).toMatchSnapshot();
  });

  it("birth dates written month first", async () => {
    const file = csv("Nombre,Teléfono,Fecha de nacimiento", "María,612345678,05/25/1990", "Eva,613000222,11/05/1985");
    const out = await new ImportService(emptyDb()).dryRunClients(T, file, "clients.csv");
    expect([out.warnings, out.preview.map((p: Row) => p.data.dateOfBirth)]).toMatchSnapshot();
  });
});

describe("a service file, row by row", () => {
  const FILE = csv(
    "Servicio,Duración,Precio,Categoría,Descripción",
    "Corte mujer,45 min,25,Peluquería,Lavado y corte",
    ",x,y,,",
    "Tinte,,,,",
    "Mechas,2,-5,,",
    "Manicura,1 h,22,Uñas,",
    "corte mujer,30,20,,",
    "Peinado,10 horas y media,gratis,,",
  );
  const KNOWN = [{ id: "s1", name: "Manicura" }];

  it("the preview", async () => {
    const out = await new ImportService(emptyDb({ service: { findMany: KNOWN } })).dryRunServices(T, FILE, "servicios.csv");
    expect(shown(out)).toMatchSnapshot();
  });

  it("the database refuses the rows", async () => {
    const out: unknown[] = [];
    for (const err of [failure("P2002", ["tenantId", "name"]), failure("P2000"), failure("P2003"), new Error("boom")]) {
      const throwing = () => {
        throw err;
      };
      const db = emptyDb({ service: { findMany: KNOWN, create: throwing, update: throwing } });
      out.push(shown(await new ImportService(db).commitServices(T, FILE, "servicios.csv")).errors);
    }
    expect(out).toMatchSnapshot();
  });
});

describe("an appointment file, row by row", () => {
  const service = (id: string, name: string) => ({ id, name, duration: 45, price: "25.00", currency: "EUR" });
  const SERVICES = [
    service("s1", "Corte y peinado"),
    service("s2", "Corte caballero"),
    service("s3", "Manicura"),
    service("s4", "Color raíz"),
    service("s5", "Color completo"),
    service("s6", "Color fantasía"),
    service("s7", "Color y mechas"),
  ];
  const PROFESSIONALS = [
    { id: "p1", firstName: "Ana", lastName: "López" },
    { id: "p2", firstName: "Ana", lastName: "Ruiz" },
    { id: "p3", firstName: "Marta", lastName: "Gil" },
    { id: "p4", firstName: "Ana", lastName: "Sanz" },
    { id: "p5", firstName: "Ana", lastName: "Vega" },
  ];
  const CLIENTS = [{ id: "c1", email: "rosa@salon.example", phone: "+34699000222", firstName: "Rosa", lastName: "Mar" }];
  const salon = (over: Record<string, Row> = {}, professionals = PROFESSIONALS) =>
    emptyDb({
      service: { findMany: SERVICES },
      professional: { findMany: professionals },
      client: { findMany: CLIENTS },
      ...over,
    });
  const HEADER = "Fecha,Hora,Cliente,Teléfono,Email,Servicio,Profesional,Duración,Estado";
  const FILE = csv(
    HEADER,
    "05/10/2099,10:30,María García,612345678,,Manicura,Marta,,",
    "x,y,,,,,,abc,",
    ",,Pedro Ruiz,,,Corte,Ana López,,",
    "05/10/2099,11:00,Eva Sanz,,,Pedicura,Lola,,",
    "05/10/2099,12:00,Luis Pérez,,,Manicura,Marta,,Cancelada",
    "05/10/2001,12:00,Luis Pérez,,,Manicura,Marta,,",
    "06/10/2099,10:00,Lucía García,612345678,,Peinado,Marta Gil,,",
    "05/10/2099,10:30,María García,612345678,,Manicura,Marta,,",
    "07/10/2099,10:00,Rosa Mar,,rosa@salon.example,Color,Ana,,",
    "07/10/2099,11:00,Rosa Mar,,,Corte caballero,,3,",
    "07/10/2099,12:00,Rosa Mar,,,Manicura,Ana Ruiz,700,",
    "07/10/2099,13:00,Rosa Mar,,,Peinado,Ana Ruiz,60,",
    "07/10/2099,14:00,Rosa Mar,,,Manicura,Ana Ruiz,,",
    "08/10/2099,25:00,Nuria Rey,,,Manicura,Ana Ruiz,,",
    "32/10/2099,10:00,Nuria Rey,,,Manicura,Ana Ruiz,,No presentada",
    "32/10/2099,10:00,Nuria Rey,,,{service},{text},,",
  );

  it("the preview", async () => {
    const out = await new ImportService(salon()).dryRunAppointments(T, FILE, "agenda.csv");
    expect([shown(out), out.newClients]).toMatchSnapshot();
  });

  it("a salon with one professional, and one with none", async () => {
    const file = csv(HEADER, "05/10/2099,10:30,María García,612345678,,Manicura,,,", "05/10/2099,11:30,Eva Sanz,,,Manicura,Lola,,");
    expect([
      shown(await new ImportService(salon({}, [PROFESSIONALS[2]])).dryRunAppointments(T, file, "agenda.csv")),
      shown(await new ImportService(salon({}, [])).dryRunAppointments(T, file, "agenda.csv")),
    ]).toMatchSnapshot();
  });

  it("the import, and what it writes on each appointment", async () => {
    const written: unknown[] = [];
    const db = salon({
      appointment: {
        create: (q: any) => {
          written.push([q.data.scheduledTime, q.data.serviceName, q.data.internalNotes]);
          return { id: "a-new" };
        },
      },
    });
    const out = await new ImportService(db).commitAppointments(T, FILE, "agenda de Booksy.csv", { sendReminders: false });
    expect([shown(out), out.newClients, written]).toMatchSnapshot();
  });

  it("the database refuses the rows", async () => {
    const file = csv(HEADER, "05/10/2099,10:30,María García,612345678,,Manicura,Marta,,", "07/10/2099,14:00,Rosa Mar,,,Manicura,Ana Ruiz,,");
    const out: unknown[] = [];
    for (const err of [failure("P2003"), failure("P2025"), failure("P2002", ["email"]), failure("P2002", ["slot"]), failure("P2000"), new Error("boom")]) {
      const throwing = () => {
        throw err;
      };
      out.push(shown(await new ImportService(salon({ appointment: { create: throwing } })).commitAppointments(T, file, "agenda.csv")).errors);
    }
    expect(out).toMatchSnapshot();
  });

  it("dates written month first", async () => {
    const file = csv(HEADER, "10/25/2099,10:30,María García,612345678,,Manicura,Marta,,", "11/05/2099 9:00 AM,,Eva Sanz,613000222,,Manicura,Marta,,");
    const out = await new ImportService(salon()).dryRunAppointments(T, file, "appointments.csv");
    expect([out.warnings, out.preview.map((p: Row) => [p.data.date, p.data.time, p.status])]).toMatchSnapshot();
  });
});

describe("the template files", () => {
  it("clients and services", () => {
    const svc = new ImportService(emptyDb());
    expect([svc.getClientTemplate(), svc.getServiceTemplate()]).toMatchSnapshot();
  });
});
