import { BadRequestException, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../common/prisma/prisma.service";
import type { Response } from "express";
import * as Papa from "papaparse";
import ExcelJS from "exceljs";
import { PaymentFilters, paymentWhere } from "../payments/payments-query";
import { scheduledDateRange } from "../analytics/analytics-metrics";
import { LocationScope, appointmentLocationWhere } from "../analytics/analytics-location";
import { moneyFormatOf } from "@kira/shared";
import { CSV_FORMULA_START } from "../common/csv-cell";
import { bookedServiceName, VISIT_NAME_ROWS, visitServiceName, type VisitNameRow } from "../appointments/appointment-snapshot";
import { clientsWhoRefusedMarketing } from "../consent/marketing-consent";
import { clientText as t } from "../translations/client-texts";

export type ExportEntity =
  | "clients"
  | "appointments"
  | "payments"
  | "services"
  | "professionals"
  | "wallet-transactions"
  | "gift-cards";

export type ExportFormat = "csv" | "xlsx";

const PAGE_SIZE = 1000;
const MAX_XLSX_ROWS = 100_000;

/**
 * A client's name or notes starting with `=`, `+`, `-`, `@`, a tab or a
 * carriage return is read as a formula when the CSV is opened in a
 * spreadsheet. `escapeFormulae` prefixes those cells with a quote (and
 * quotes them) so they stay text; Papa applies it to string values only, so
 * numbers stay numbers. The pattern is the one every CSV of the backend uses
 * (common/csv-cell.ts). (XLSX cells are written as strings, never formulas.)
 */
const CSV_OPTIONS = { escapeFormulae: CSV_FORMULA_START } as const;

/**
 * The files a salon opens itself (payments, clients, appointments) are read
 * in a Spanish spreadsheet: amounts in euros with a decimal comma, so the
 * columns are separated by semicolons (what Excel in Spanish expects), and a
 * BOM so accents open right. A phone ("+34 600 111 222") starts like a
 * formula but is only digits, so it goes without the quote.
 */
const SPANISH_CSV_OPTIONS = {
  escapeFormulae: new RegExp(`(?!^\\+\\d[\\d ]{5,20}$)(?:${CSV_FORMULA_START.source})`),
  delimiter: ";",
} as const;

/** Those files' names; the others keep the entity's. */
const SPANISH_FILES: Partial<Record<ExportEntity, string>> = {
  payments: "pagos",
  clients: "clientas",
  appointments: "citas",
};

const METHOD_LABELS: Record<string, string> = {
  cash: "Efectivo",
  card: "Tarjeta",
  bizum: "Bizum",
  bank_transfer: "Transferencia",
  wallet: "Cartera",
  gift_card: "Tarjeta regalo",
  loyalty_points: "Puntos",
};
const STATUS_LABELS: Record<string, string> = {
  pending: "Pendiente",
  paid: "Pagado",
  failed: "Fallido",
  refunded: "Devuelto",
};
const APPOINTMENT_STATUS_LABELS: Record<string, string> = {
  pending: "Por confirmar",
  confirmed: "Confirmada",
  in_progress: "En curso",
  completed: "Completada",
  cancelled: "Cancelada",
  no_show: "No se presentó",
};
const CLIENT_STATUS_LABELS: Record<string, string> = {
  active: "Activa",
  inactive: "Inactiva",
  blocked: "Bloqueada",
};

const personName = (p: { firstName?: string | null; lastName?: string | null } | null | undefined) =>
  p ? `${p.firstName ?? ""} ${p.lastName ?? ""}`.replace(/\s+/g, " ").trim() : "";

/** ["látex", "tinte"] -> "látex, tinte"; anything that is not a list of texts, "". */
const listCell = (value: unknown) =>
  (Array.isArray(value) ? value.filter((v) => typeof v === "string" && v.trim()) : []).join(", ");

/** A calendar day stored as its UTC midnight -> "dd/mm/aaaa". */
function dayCell(value: unknown): string {
  const day = value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "").slice(0, 10);
  return DAY.test(day) ? day.split("-").reverse().join("/") : "";
}

/** The salon's clock and the sign of its money, for the files it opens itself. */
interface SalonWays {
  timeZone: string;
  currency: string;
}

/** "€" for a Spanish salon: the sign its amounts' columns are headed with. */
function currencySign(salon?: { country?: string | null; currency?: string | null } | null): string {
  const { locale, currency } = moneyFormatOf(salon);
  return (
    new Intl.NumberFormat(locale, { style: "currency", currency }).formatToParts(0).find((part) => part.type === "currency")
      ?.value ?? currency
  );
}

const FALLBACK_WAYS: SalonWays = { timeZone: "Europe/Madrid", currency: currencySign() };

/** 5000 -> "50,00" (CSV) or 50 (XLSX, a number cell). */
function eurosCell(cents: number, format: ExportFormat): string | number {
  const euros = Math.round(cents) / 100;
  return format === "csv" ? euros.toFixed(2).replace(".", ",") : euros;
}

/** "dd/mm/aaaa hh:mm" on the salon's clock. */
function salonDateTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("es-ES", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(date)
    .replace(",", "");
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day "YYYY-MM-DD" (2026-02-31 is not one). */
function isDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * The appointments export's optional date range, as a filter on
 * `scheduledDate`: salon calendar days, both inclusive (an appointment's day
 * is stored as the salon's calendar date, so no timezone is needed). Either
 * end may be left open. 400 for a day that is not one, or from after to.
 */
export function appointmentDayFilter(dateFrom?: string, dateTo?: string): { gte?: Date; lt?: Date } | undefined {
  if (!dateFrom && !dateTo) return undefined;
  for (const d of [dateFrom, dateTo]) {
    if (d && !isDay(d)) throw new BadRequestException(t("export.form.dateInvalid"));
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new BadRequestException(t("export.error.fromAfterTo"));
  }
  return {
    ...(dateFrom ? { gte: scheduledDateRange({ start: dateFrom, end: dateFrom }).gte } : {}),
    ...(dateTo ? { lt: scheduledDateRange({ start: dateTo, end: dateTo }).lt } : {}),
  };
}

/** What a payment was for: its visit's services, else a till sale. */
export function paymentConcept(p: {
  description?: string | null;
  metadata?: unknown;
  appointment?: {
    serviceName?: string | null;
    service?: { name?: string | null } | null;
    services?: ReadonlyArray<VisitNameRow> | null;
  } | null;
}): string {
  const service = visitServiceName(p.appointment, "");
  if (service) return service;
  const desc = (p.description ?? "").trim();
  // The till writes "Venta en caja: Corte" or "Venta rápida: Champú" itself.
  if (/^Venta (en caja|rápida)\b/i.test(desc)) return desc;
  const sale = desc.replace(/^POS Sale:\s*/i, "");
  if ((p.metadata as { posSaleId?: string } | null)?.posSaleId || sale !== desc) {
    return sale ? `Venta en caja: ${sale}` : "Venta en caja";
  }
  return desc;
}

/**
 * The payments export's filter for one location (Empresa): the payments of
 * the location's appointments, by Analítica's rule (booked there, or with no
 * location and a professional who works there). A till sale with no
 * appointment cannot be placed (a till sale has no location), so it is left
 * out while a location is chosen, as Analítica leaves products out.
 */
export function paymentsExportWhere(where: Prisma.PaymentWhereInput, scope?: LocationScope): Prisma.PaymentWhereInput {
  if (!scope) return where;
  return { AND: [where, { appointment: { is: appointmentLocationWhere(scope) as Prisma.AppointmentWhereInput } }] };
}

@Injectable()
export class ExportsService {
  constructor(private readonly prisma: PrismaService) {}

  async stream(
    tenantId: string,
    entity: ExportEntity,
    format: ExportFormat,
    res: Response,
    /**
     * Payments: the Pagos page's filters (status, method, dates).
     * Appointments: dateFrom / dateTo only, salon days (appointmentDayFilter).
     */
    filters: PaymentFilters = {},
    /**
     * Appointments and payments only, Empresa: one location
     * (analytics-location.ts), checked by the controller to be this salon's.
     */
    scope?: LocationScope,
  ): Promise<void> {
    const spanish = SPANISH_FILES[entity];
    const salon = spanish ? await this.salonWays(tenantId) : FALLBACK_WAYS;
    const fetchPage = (cursor?: any) =>
      entity === "payments"
        ? this.fetchPayments(tenantId, filters, salon, format, cursor, scope)
        : entity === "clients"
          ? this.fetchClients(tenantId, salon, format, cursor)
          : entity === "appointments"
            ? this.fetchAppointments(tenantId, filters, salon, format, cursor, scope)
            : this.fetchPage(tenantId, entity, cursor);
    const csvOptions = spanish ? SPANISH_CSV_OPTIONS : CSV_OPTIONS;

    const filename = `${spanish ?? entity}-${new Date().toISOString().slice(0, 10)}.${format}`;
    if (format === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${filename}"`,
      );
    } else {
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${filename}"`,
      );
    }

    if (format === "csv") {
      let header: string[] | null = null;
      let cursor: any = undefined;
      let hasMore = true;
      while (hasMore) {
        const { rows, nextCursor } = await fetchPage(cursor);
        if (rows.length === 0) {
          hasMore = false;
          break;
        }
        if (!header) {
          header = Object.keys(rows[0]);
          res.write((spanish ? "﻿" : "") + Papa.unparse([header], csvOptions) + "\n");
        }
        // `Papa.unparse(rows)` with object arrays emits a header row by default;
        // pass `{ header: false }` so we don't duplicate the header on subsequent pages.
        // Each page ends its last line: the next page's first row was glued to it.
        res.write(Papa.unparse(rows, { ...csvOptions, header: false }) + "\n");
        if (!nextCursor) {
          hasMore = false;
          break;
        }
        cursor = nextCursor;
      }
      if (!header) {
        res.write("");
      }
      res.end();
      return;
    }

    // XLSX streaming
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: false,
    });
    const sheet = workbook.addWorksheet(entity);
    let header: string[] | null = null;
    let totalRows = 0;
    let cursor: any = undefined;
    while (totalRows < MAX_XLSX_ROWS) {
      const { rows, nextCursor } = await fetchPage(cursor);
      if (rows.length === 0) break;
      if (!header) {
        header = Object.keys(rows[0]);
        sheet.columns = header.map((h) => ({ header: h, key: h }));
      }
      rows.forEach((row: any) => {
        sheet.addRow(row).commit();
        totalRows += 1;
      });
      if (!nextCursor) break;
      cursor = nextCursor;
    }
    if (!header) {
      sheet.addRow({}).commit();
    }
    await workbook.commit();
  }

  private async salonWays(tenantId: string): Promise<SalonWays> {
    try {
      const tenant = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { timezone: true, country: true, currency: true },
      });
      return { timeZone: tenant?.timezone || FALLBACK_WAYS.timeZone, currency: currencySign(tenant) };
    } catch {
      return FALLBACK_WAYS;
    }
  }

  /**
   * The Pagos page's list as a file: its filters, newest first, Spanish
   * headers, the client's name, what it was for, euros (not cents) and what
   * was refunded of each payment.
   */
  private async fetchPayments(
    tenantId: string,
    filters: PaymentFilters,
    { timeZone, currency }: SalonWays,
    format: ExportFormat,
    cursor?: string,
    scope?: LocationScope,
  ): Promise<{ rows: any[]; nextCursor?: any }> {
    const take = PAGE_SIZE;
    const rows = await this.prisma.payment.findMany({
      where: paymentsExportWhere(paymentWhere(tenantId, filters, timeZone), scope),
      take,
      skip: cursor ? 1 : 0,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        client: { select: { firstName: true, lastName: true } },
        appointment: {
          select: {
            serviceName: true,
            service: { select: { name: true } },
            services: { ...VISIT_NAME_ROWS, orderBy: [...VISIT_NAME_ROWS.orderBy] },
          },
        },
        refunds: { where: { status: "succeeded" }, select: { amount: true } },
      },
    });
    return {
      rows: rows.map((r: any) => {
        const refunded = (r.refunds ?? []).reduce((s: number, x: { amount: number }) => s + x.amount, 0);
        const name = r.client ? `${r.client.firstName ?? ""} ${r.client.lastName ?? ""}`.trim() : "";
        return {
          Fecha: r.createdAt instanceof Date ? salonDateTime(r.createdAt, timeZone) : String(r.createdAt ?? ""),
          Clienta: name,
          Concepto: paymentConcept(r),
          "Forma de pago": METHOD_LABELS[r.method] ?? r.method,
          Estado: STATUS_LABELS[r.status] ?? r.status,
          [`Importe (${currency})`]: eurosCell(r.amount ?? 0, format),
          [`Devuelto (${currency})`]: eurosCell(refunded, format),
          "ID del cobro": r.id,
        };
      }),
      nextCursor: rows.length === take ? rows[rows.length - 1].id : undefined,
    };
  }

  /**
   * The clients' list with what the salon keeps of each one: contact, birth
   * date, notes and allergies, and whether she said no to promotions (a list
   * without it ends up in a mailing she asked not to get). Only named
   * columns: never the password hash or tokens. Owner and admins only, who
   * read the same on each client's record.
   */
  private async fetchClients(
    tenantId: string,
    { timeZone, currency }: SalonWays,
    format: ExportFormat,
    cursor?: string,
  ): Promise<{ rows: any[]; nextCursor?: any }> {
    const take = PAGE_SIZE;
    const rows = await this.prisma.client.findMany({
      where: { tenantId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        phone: true,
        email: true,
        dateOfBirth: true,
        taxId: true,
        status: true,
        notes: true,
        allergies: true,
        medicalConditions: true,
        tags: true,
        visitCount: true,
        lastVisit: true,
        totalSpent: true,
        createdAt: true,
      },
      take,
      skip: cursor ? 1 : 0,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }],
    });
    const refused =
      rows.length > 0 ? await clientsWhoRefusedMarketing(this.prisma, tenantId, rows.map((r) => r.id)) : new Set<string>();
    return {
      rows: rows.map((r: any) => ({
        Nombre: r.firstName ?? "",
        Apellidos: r.lastName ?? "",
        Teléfono: r.phone ?? "",
        Email: r.email ?? "",
        "Fecha de nacimiento": dayCell(r.dateOfBirth),
        NIF: r.taxId ?? "",
        Estado: CLIENT_STATUS_LABELS[r.status] ?? r.status ?? "",
        Notas: r.notes ?? "",
        Alergias: listCell(r.allergies),
        "Observaciones de salud": listCell(r.medicalConditions),
        Etiquetas: listCell(r.tags),
        "No quiere promociones por email": refused.has(r.id) ? "Sí" : "No",
        Visitas: r.visitCount ?? 0,
        "Última visita": dayCell(r.lastVisit),
        // Euros in this column, not cents (client-stats.ts).
        [`Gastado (${currency})`]: eurosCell(Number(r.totalSpent ?? 0) * 100, format),
        "Fecha de alta": r.createdAt instanceof Date ? salonDateTime(r.createdAt, timeZone).slice(0, 10) : "",
        "ID de la clienta": r.id,
      })),
      nextCursor: rows.length === take ? rows[rows.length - 1].id : undefined,
    };
  }

  /**
   * The agenda as the salon reads it: who came (and the client's record it is
   * on, when somebody else booked for her), what for, with whom, and how it
   * ended, oldest first. The day and hour are the salon's own clock, as
   * stored. The money is the visit's: what it adds up to and what is paid.
   */
  private async fetchAppointments(
    tenantId: string,
    filters: PaymentFilters,
    { timeZone, currency }: SalonWays,
    format: ExportFormat,
    cursor?: string,
    scope?: LocationScope,
  ): Promise<{ rows: any[]; nextCursor?: any }> {
    const take = PAGE_SIZE;
    const scheduledDate = appointmentDayFilter(filters.dateFrom, filters.dateTo);
    const rows = await this.prisma.appointment.findMany({
      where: { tenantId, ...(scheduledDate ? { scheduledDate } : {}), ...appointmentLocationWhere(scope) },
      select: {
        id: true,
        scheduledDate: true,
        scheduledTime: true,
        duration: true,
        status: true,
        paymentHoldUntil: true,
        bookedForName: true,
        totalAmount: true,
        amountPaid: true,
        notes: true,
        createdAt: true,
        serviceName: true,
        client: { select: { firstName: true, lastName: true, phone: true } },
        service: { select: { name: true } },
        professional: { select: { firstName: true, lastName: true } },
        services: {
          select: {
            serviceName: true,
            service: { select: { name: true } },
            professional: { select: { firstName: true, lastName: true } },
          },
        },
        salonLocation: { select: { name: true } },
      },
      take,
      skip: cursor ? 1 : 0,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: [{ scheduledDate: "asc" }, { scheduledTime: "asc" }, { id: "asc" }],
    });
    return {
      rows: rows.map((r: any) => {
        const lines: any[] = r.services?.length ? r.services : [r];
        const team = [...new Set(lines.map((l) => personName(l.professional) || personName(r.professional)))];
        return {
          Fecha: dayCell(r.scheduledDate),
          Hora: r.scheduledTime ?? "",
          Clienta: personName(r.client),
          "A nombre de": r.bookedForName ?? "",
          Teléfono: r.client?.phone ?? "",
          Servicios: lines.map((l) => bookedServiceName(l, "Servicio")).join(", "),
          Profesional: team.filter(Boolean).join(", "),
          "Duración (min)": r.duration ?? "",
          Estado: r.paymentHoldUntil ? "Esperando el pago online" : APPOINTMENT_STATUS_LABELS[r.status] ?? r.status,
          [`Importe (${currency})`]: eurosCell(Number(r.totalAmount ?? 0), format),
          [`Pagado (${currency})`]: eurosCell(Number(r.amountPaid ?? 0), format),
          Local: r.salonLocation?.name ?? "",
          Notas: r.notes ?? "",
          "Reservada el": r.createdAt instanceof Date ? salonDateTime(r.createdAt, timeZone) : "",
          "ID de la cita": r.id,
        };
      }),
      nextCursor: rows.length === take ? rows[rows.length - 1].id : undefined,
    };
  }

  private async fetchPage(
    tenantId: string,
    entity: Exclude<ExportEntity, "payments" | "clients" | "appointments">,
    cursor?: any,
  ): Promise<{ rows: any[]; nextCursor?: any }> {
    const take = PAGE_SIZE;
    switch (entity) {
      case "services": {
        const rows = await this.prisma.service.findMany({
          where: { tenantId },
          take,
          skip: cursor ? 1 : 0,
          cursor: cursor ? { id: cursor } : undefined,
          orderBy: { id: "asc" },
        });
        return {
          rows: rows.map((r: any) => ({
            id: r.id,
            name: r.name,
            duration: r.duration,
            price: r.price,
            isActive: r.isActive,
          })),
          nextCursor: rows.length === take ? rows[rows.length - 1].id : undefined,
        };
      }
      case "professionals": {
        const rows = await this.prisma.professional.findMany({
          where: { tenantId },
          take,
          skip: cursor ? 1 : 0,
          cursor: cursor ? { id: cursor } : undefined,
          orderBy: { id: "asc" },
        });
        return {
          rows: rows.map((r: any) => ({
            id: r.id,
            firstName: r.firstName,
            lastName: r.lastName,
            email: r.email,
            phone: r.phone,
            isActive: r.isActive,
          })),
          nextCursor: rows.length === take ? rows[rows.length - 1].id : undefined,
        };
      }
      case "wallet-transactions": {
        const rows = await this.prisma.walletTransaction.findMany({
          where: { wallet: { tenantId } },
          take,
          skip: cursor ? 1 : 0,
          cursor: cursor ? { id: cursor } : undefined,
          orderBy: { id: "asc" },
        });
        return {
          rows: rows.map((r: any) => ({
            id: r.id,
            walletId: r.walletId,
            type: r.type,
            amount: r.amount,
            balanceAfter: r.balanceAfter,
            // How a top-up was paid (cash, card, bizum, bank_transfer); empty for other movements.
            method: r.method ?? "",
            createdAt: r.createdAt,
          })),
          nextCursor: rows.length === take ? rows[rows.length - 1].id : undefined,
        };
      }
      case "gift-cards": {
        const rows = await this.prisma.giftCard.findMany({
          where: { tenantId },
          take,
          skip: cursor ? 1 : 0,
          cursor: cursor ? { id: cursor } : undefined,
          orderBy: { id: "asc" },
        });
        return {
          rows: rows.map((r: any) => ({
            id: r.id,
            code: r.code,
            initialAmount: r.initialAmount,
            currentBalance: r.currentBalance,
            isActive: r.isActive,
            expiresAt: r.expiresAt,
            createdAt: r.createdAt,
          })),
          nextCursor: rows.length === take ? rows[rows.length - 1].id : undefined,
        };
      }
    }
  }
}
