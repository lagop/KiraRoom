import { BadRequestException } from "@nestjs/common";
import { ExportsService, appointmentDayFilter } from "./exports.service";

type Row = Record<string, any>;

function buildPrisma(rows: Row[]) {
  // Two-page cursor pagination: first page returns up to 1000 rows,
  // second page returns the tail (or empty).
  const txClients = rows.slice(0, 1000);
  const txTail = rows.slice(1000);

  const pagedQuery = jest.fn(async (args: any) => {
    const isTail = args.cursor !== undefined;
    return isTail ? txTail : txClients;
  });

  return {
    prisma: {
      client: { findMany: pagedQuery },
      appointment: { findMany: pagedQuery },
      payment: { findMany: pagedQuery },
      service: { findMany: pagedQuery },
      professional: { findMany: pagedQuery },
      walletTransaction: { findMany: pagedQuery },
      giftCard: { findMany: pagedQuery },
      tenant: { findUnique: jest.fn(async () => ({ timezone: "Europe/Madrid", country: "ES", currency: "EUR" })) },
      // Who said no to promotions (marketing-consent.ts).
      consent: { findMany: jest.fn(async () => [{ clientId: "2", responses: { accepts: false } }]) },
    },
  } as any;
}

function mockResponse(): any {
  const writable: any = {
    headers: {} as Record<string, string>,
    chunks: [] as string[],
    write(chunk: any) {
      this.chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
      return true;
    },
    end() {
      this.ended = true;
    },
    ended: false,
    setHeader(k: string, v: string) {
      this.headers[k] = v;
    },
  };
  return writable;
}

describe("ExportsService", () => {
  const tenantId = "tenant-1";

  describe("stream CSV", () => {
    it("emits header once, then data rows, with proper Content-Type", async () => {
      const rows = [
        { id: "1", firstName: "Ana", lastName: "P", email: "a@x.com", phone: "1", createdAt: "2026-01-01" },
        { id: "2", firstName: "Bea", lastName: "Q", email: "b@x.com", phone: "2", createdAt: "2026-01-02" },
      ];
      const { prisma } = buildPrisma(rows);
      const svc = new ExportsService(prisma);
      const res = mockResponse();

      await svc.stream(tenantId, "clients", "csv", res);

      const body = res.chunks.join("");
      expect(res.headers["Content-Type"]).toBe("text/csv; charset=utf-8");
      expect(res.headers["Content-Disposition"]).toContain("clientas-");
      expect(res.headers["Content-Disposition"]).toContain(".csv");
      // Header is present once.
      const headerCount = (body.match(/Nombre;Apellidos;Teléfono;Email;/g) || []).length;
      expect(headerCount).toBe(1);
      // Data rows are present.
      expect(body).toContain("Ana;P");
      expect(body).toContain("Bea;Q");
      expect(res.ended).toBe(true);
    });

    it("does NOT duplicate header on subsequent pages", async () => {
      // Build 1500 rows so pagination kicks in.
      const rows = Array.from({ length: 1500 }, (_, i) => ({
        id: String(i),
        firstName: `F${i}`,
        lastName: `L${i}`,
        email: `u${i}@x.com`,
        phone: String(i),
        createdAt: "2026-01-01",
      }));
      const { prisma } = buildPrisma(rows);
      const svc = new ExportsService(prisma);
      const res = mockResponse();

      await svc.stream(tenantId, "clients", "csv", res);

      const body = res.chunks.join("");
      const headerCount = (body.match(/Nombre;Apellidos;Teléfono;Email;/g) || []).length;
      expect(headerCount).toBe(1);
      // Spot-check rows from both pages.
      expect(body).toContain("F0;");
      expect(body).toContain("F1499;");
    });

    it("returns an empty body when no data", async () => {
      const { prisma } = buildPrisma([]);
      const svc = new ExportsService(prisma);
      const res = mockResponse();

      await svc.stream(tenantId, "clients", "csv", res);

      const body = res.chunks.join("");
      // No header, no rows — empty CSV.
      expect(body).toBe("");
      expect(res.ended).toBe(true);
    });

    it("scopes every entity query by tenantId", async () => {
      const { prisma } = buildPrisma([]);
      const svc = new ExportsService(prisma);
      const res = mockResponse();

      await svc.stream(tenantId, "appointments", "csv", res);

      const calls = (prisma.appointment.findMany as jest.Mock).mock.calls;
      expect(calls.length).toBeGreaterThan(0);
      for (const [args] of calls) {
        expect(args.where.tenantId).toBe(tenantId);
      }
    });

    it("scopes wallet transactions via the nested wallet.tenantId relation", async () => {
      const { prisma } = buildPrisma([]);
      const svc = new ExportsService(prisma);
      const res = mockResponse();

      await svc.stream(tenantId, "wallet-transactions", "csv", res);

      const calls = (prisma.walletTransaction.findMany as jest.Mock).mock.calls;
      expect(calls.length).toBeGreaterThan(0);
      for (const [args] of calls) {
        expect(args.where.wallet.tenantId).toBe(tenantId);
      }
    });
  });

  describe("stream XLSX", () => {
    it("sets xlsx content type and writes a workbook to the response", async () => {
      const rows = [
        { id: "1", firstName: "Ana", lastName: "P", email: "a@x.com", phone: "1", createdAt: "2026-01-01" },
      ];
      const { prisma } = buildPrisma(rows);
      const svc = new ExportsService(prisma);
      // ExcelJS WorkbookWriter requires a real Node.js writable stream.
      // We use a PassThrough + capture the bytes.
      const { PassThrough } = await import("stream");
      const pt = new PassThrough();
      const chunks: Buffer[] = [];
      pt.on("data", (c: Buffer) => chunks.push(c));
      const endedPromise = new Promise<void>((resolve) => pt.on("end", resolve));
      const fakeRes = Object.assign(pt, {
        setHeader(k: string, v: string) {
          (this as any).headers = { ...(this as any).headers, [k]: v };
        },
        headers: {} as Record<string, string>,
      });

      await svc.stream(tenantId, "clients", "xlsx", fakeRes as any);
      await endedPromise;

      expect(fakeRes.headers["Content-Type"]).toBe(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      expect(fakeRes.headers["Content-Disposition"]).toContain(".xlsx");
      const body = Buffer.concat(chunks);
      expect(body.length).toBeGreaterThan(0);
      // XLSX files are ZIP archives; the first 2 bytes are "PK".
      expect(body[0]).toBe(0x50);
      expect(body[1]).toBe(0x4b);
    });
  });
});

describe("ExportsService CSV: cells a spreadsheet would run", () => {
  it("keeps a value starting with = + - @ tab or CR as text", async () => {
    const rows = [
      { id: "1", firstName: '=HYPERLINK("x")', lastName: "+34", email: "-a@x.com", phone: "@SUM(1)", createdAt: "2026-01-01" },
      { id: "2", firstName: "\tTab", lastName: "\rCR", email: "b@x.com", phone: "600 111-222", createdAt: "2026-01-02" },
      { id: "3", firstName: "Ana", lastName: "López", email: "a@x.com", phone: "600111222", createdAt: "2026-01-03" },
    ];
    const { prisma } = buildPrisma(rows);
    const res = mockResponse();

    await new ExportsService(prisma).stream("tenant-1", "clients", "csv", res);

    const body = res.chunks.join("");
    expect(body).toContain(`"'=HYPERLINK(""x"")"`);
    expect(body).toContain(`"'+34"`);
    expect(body).toContain(`"'-a@x.com"`);
    expect(body).toContain(`"'@SUM(1)"`);
    expect(body).toContain(`"'\tTab"`);
    expect(body).toContain(`"'\rCR"`);
    // Ordinary values, a dash inside included, are untouched.
    expect(body).toContain("600 111-222");
    expect(body).toContain("Ana;López;600111222;a@x.com;");
  });

  it("starts each page on its own line", async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({ id: String(i), firstName: `F${i}` }));
    const { prisma } = buildPrisma(rows);
    const res = mockResponse();

    await new ExportsService(prisma).stream("tenant-1", "clients", "csv", res);

    const lines = res.chunks.join("").split(/\r?\n/).filter(Boolean);
    expect(lines).toHaveLength(1 + 1001);
    expect(lines[1000]).toMatch(/^F999;.*;999$/);
    expect(lines[1001]).toMatch(/^F1000;.*;1000$/);
  });
});

describe("appointments export date range (S3)", () => {
  it("filters on the salon day the appointment is booked for, both ends inclusive", async () => {
    const findMany = jest.fn(async () => [
      {
        id: "a1",
        client: { firstName: "Itziar", lastName: "Ramos", phone: "600111222" },
        bookedForName: "Leire Ramos",
        professional: { firstName: "Marta", lastName: "Gil" },
        scheduledDate: new Date("2026-10-05T00:00:00.000Z"),
        scheduledTime: "10:30",
        duration: 60,
        status: "completed",
        totalAmount: 4550,
        amountPaid: 2000,
        serviceName: "Corte",
        service: { name: "Corte (nombre nuevo)" },
        services: [],
        createdAt: new Date("2026-10-01T22:15:00.000Z"),
      },
    ]);
    const svc = new ExportsService({ appointment: { findMany } } as any);
    const res: any = { chunks: [] as string[], write(c: string) { this.chunks.push(c); return true; }, end() {}, setHeader() {} };

    await svc.stream("t1", "appointments", "csv", res, { dateFrom: "2026-10-01", dateTo: "2026-10-31" });

    expect((findMany.mock.calls[0] as any[])[0].where).toEqual({
      tenantId: "t1",
      scheduledDate: { gte: new Date("2026-10-01T00:00:00.000Z"), lt: new Date("2026-11-01T00:00:00.000Z") },
    });
    const body = res.chunks.join("");
    const [header, line] = body.split(/\r?\n/);
    expect(header).toBe(
      "\uFEFFFecha;Hora;Clienta;A nombre de;Teléfono;Servicios;Profesional;Duración (min);Estado;" +
        "Importe (€);Pagado (€);Local;Notas;Reservada el;ID de la cita",
    );
    // Names instead of internal ids, the service as it was booked, euros, and the salon's own clock.
    expect(line).toBe(
      "05/10/2026;10:30;Itziar Ramos;Leire Ramos;600111222;Corte;Marta Gil;60;Completada;45,50;20,00;;;02/10/2026 00:15;a1",
    );
  });

  it("leaves either end open, and refuses days that are not days or a reversed range", () => {
    expect(appointmentDayFilter()).toBeUndefined();
    expect(appointmentDayFilter("2026-10-01")).toEqual({ gte: new Date("2026-10-01T00:00:00.000Z") });
    expect(appointmentDayFilter(undefined, "2026-10-31")).toEqual({ lt: new Date("2026-11-01T00:00:00.000Z") });
    expect(() => appointmentDayFilter("2026-02-31")).toThrow(BadRequestException);
    expect(() => appointmentDayFilter("2026-10-31", "2026-10-01")).toThrow(BadRequestException);
  });
});

describe("the clients' file", () => {
  const row = {
    id: "2",
    firstName: "Itziar",
    lastName: "Ramos",
    phone: "600111222",
    email: "i@x.com",
    dateOfBirth: new Date("1990-04-23T00:00:00.000Z"),
    taxId: null,
    status: "active",
    notes: "Prefiere tardes",
    allergies: ["látex", "amoniaco"],
    medicalConditions: [],
    tags: ["VIP"],
    visitCount: 3,
    lastVisit: new Date("2026-10-05T00:00:00.000Z"),
    totalSpent: 120.5,
    createdAt: new Date("2026-01-01T10:00:00.000Z"),
    passwordHash: "secret",
  };
  async function file(rows: Row[]) {
    const { prisma } = buildPrisma(rows);
    const res = mockResponse();
    await new ExportsService(prisma).stream("tenant-1", "clients", "csv", res);
    return { prisma, lines: (res.chunks.join("") as string).split(/\r?\n/) };
  }

  it("carries what the salon keeps of each client, and who said no to promotions", async () => {
    const { lines } = await file([row, { ...row, id: "3", firstName: "Ana", allergies: null, dateOfBirth: null, lastVisit: null }]);
    expect(lines[0]).toBe(
      "\uFEFFNombre;Apellidos;Teléfono;Email;Fecha de nacimiento;NIF;Estado;Notas;Alergias;Observaciones de salud;" +
        "Etiquetas;No quiere promociones por email;Visitas;Última visita;Gastado (€);Fecha de alta;ID de la clienta",
    );
    expect(lines[1]).toBe(
      "Itziar;Ramos;600111222;i@x.com;23/04/1990;;Activa;Prefiere tardes;látex, amoniaco;;VIP;Sí;3;05/10/2026;120,50;01/01/2026;2",
    );
    expect(lines[2]).toContain("Ana;Ramos;600111222;i@x.com;;;Activa;Prefiere tardes;;;VIP;No;3;;");
  });

  it("a phone with its prefix stays a phone; anything else that starts like a formula does not run", async () => {
    const { lines } = await file([
      { ...row, phone: "+34 600 111 222" },
      { ...row, phone: "+34600111222" },
      { ...row, phone: "+34600111222+cmd|' /C calc'!A0", notes: "+1+1" },
    ]);
    expect(lines[1]).toContain(";Ramos;+34 600 111 222;");
    expect(lines[2]).toContain(";Ramos;+34600111222;");
    expect(lines[3]).toContain(`;"'+34600111222+cmd|' /C calc'!A0";`);
    expect(lines[3]).toContain(`;"'+1+1";`);
  });

  it("reads named columns only: never the password hash or a token", async () => {
    const { prisma, lines } = await file([row]);
    const { select } = prisma.client.findMany.mock.calls[0][0];
    expect(Object.keys(select).some((k) => /password|token/i.test(k))).toBe(false);
    expect(lines.join("\n")).not.toContain("secret");
  });
});

describe("the payments' file", () => {
  it("writes Bizum as the salon reads it", async () => {
    const { prisma } = buildPrisma([{ id: "1", method: "bizum", amount: 20, createdAt: new Date("2027-01-15T10:00:00Z") } as any]);
    const res = mockResponse();
    await new ExportsService(prisma).stream("tenant-1", "payments", "csv", res);
    const body = res.chunks.join("") as string;
    expect(body).toContain("Bizum");
    expect(body).not.toContain("bizum");
  });
});
