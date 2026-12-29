import { Injectable, BadRequestException, Logger, Optional } from "@nestjs/common";
import { salonCurrencyById } from "../common/salon-currency";
import { PrismaService } from "../common/prisma/prisma.service";
// @ts-ignore - papaparse lacks bundled types in some setups
import * as Papa from "papaparse";
import {
  AppointmentSource,
  AppointmentStatus,
  ImportStatus,
  ImportType,
  PaymentStatus,
  Prisma,
} from "@prisma/client";
import { phoneKey } from "../common/phone";
import { salonInstant } from "../appointments/salon-time";
import {
  ClientRow,
  FileKind,
  ServiceRow,
  ReadInfo,
  clientRowErrors,
  hasMainColumn,
  headerScore,
  isTotalsRow,
  nameCandidates,
  nameKey,
  nameMatches,
  sameName,
  readAppointmentRows,
  readClientRows,
  readServiceRows,
  serviceRowErrors,
  unusedColumns,
} from "./columns";
import { MAX_CELL_CHARS, MAX_ROWS, readXlsx, SpreadsheetError } from "./spreadsheet";
import { HEADER_SEARCH_ROWS, Table, TableRow, columnNames, headerPosition, namedRow } from "./table";
import { appointmentLocations } from "../multi-location/appointment-location";
import { ConsentService } from "../consent/consent.service";
import { clientText as t } from "../translations/client-texts";

/** The uploaded file: CSV text, or the bytes of an .xlsx (its first sheet is read). */
export type ImportFile = string | { xlsx: Buffer };

type RowErrors = { col: string; msg: string }[];

/** One appointment row as the preview shows it: what it matched. */
export interface AppointmentPreview {
  date?: string;
  time?: string;
  clientName: string;
  service: string;
  professional: string;
}

export interface PreviewRow {
  rowIndex: number;
  data: ClientRow | ServiceRow | AppointmentPreview;
  errors: RowErrors;
  /** skip: left out on purpose (an appointment already past or cancelled). */
  status: "ok" | "duplicate" | "invalid" | "update" | "skip";
  existingId?: string;
  note?: string;
}

export interface AppointmentImportOptions {
  /** false: mark the reminders as sent (the old program may still send its own). */
  sendReminders?: boolean;
}

/** An appointment's identity for "already in the agenda". */
function slotKey(professionalId: string, date: Date | string, time: string, client: string): string {
  const day = typeof date === "string" ? date.slice(0, 10) : date.toISOString().slice(0, 10);
  return `${professionalId}|${day}|${time}|${client}`;
}

function ambiguous(text: string, names: string[]): string {
  const shown = names.slice(0, 3).join(", ") + (names.length > 3 ? "…" : "");
  return t("dataimport.reason.ambiguous", { name: text, candidates: shown });
}

/**
 * A client's notes after an import with action=update: the file's notes are
 * added after the ones she has (a blank line between), not written over
 * them; nothing changes when the file has none or they are already there.
 */
export function mergeNotes(existing: string | null | undefined, incoming: string | null | undefined): string | null {
  const before = (existing ?? "").trim();
  const added = (incoming ?? "").trim();
  if (!added) return before || null;
  if (!before) return added;
  if (before.includes(added)) return before;
  return `${before}\n\n${added}`;
}

/**
 * One row that was not imported: where and why, and the row as it came in
 * the file (only in the response, for "Descargar filas con errores"; the
 * import job keeps the reasons, not the client's data).
 */
export interface ImportError {
  row: number;
  fields: RowErrors;
  data?: Record<string, unknown>;
}

/** Clients by contact key ("e:<email>", "p:<last nine digits>"), with their names. */
type IndexedClient = { id: string; firstName: string; lastName: string | null };
type ClientIndex = Map<string, IndexedClient[]>;

function contactKeys(c: { email?: string | null; phone?: string | null }): string[] {
  const keys: string[] = [];
  if (c.email) keys.push(`e:${c.email.toLowerCase()}`);
  if (c.phone && phoneKey(c.phone)) keys.push(`p:${phoneKey(c.phone)}`);
  return keys;
}

/** Neither email nor phone: known by name only. */
function hasNoContact(c: { email?: string | null; phone?: string | null }): boolean {
  return !c.email && !c.phone;
}

function wholeName(c: { firstName: string; lastName?: string | null }): string {
  return nameKey(`${c.firstName} ${c.lastName ?? ""}`);
}

function indexClient(index: ClientIndex, keys: string[], c: IndexedClient): void {
  for (const k of keys) index.set(k, [...(index.get(k) ?? []), c]);
}

/**
 * The client this row is: the one with its email, else one with its phone
 * and the same name (sameName). A phone shared with someone of another name
 * is a relative's (a mother gives hers for her daughter), so no match, and
 * `sharesPhoneWith` names who has it (O7).
 */
function findClient(
  index: ClientIndex,
  row: { email?: string | null; phone?: string | null; firstName: string; lastName?: string | null },
): { id?: string; sharesPhoneWith?: string } {
  if (row.email) {
    const byEmail = index.get(`e:${row.email.toLowerCase()}`);
    if (byEmail?.length) return { id: byEmail[0].id };
  }
  const key = row.phone ? phoneKey(row.phone) : null;
  if (!key) return {};
  const byPhone = index.get(`p:${key}`) ?? [];
  const same = byPhone.find((c) => sameName(c, row));
  if (same) return { id: same.id };
  const other = byPhone[0];
  return other ? { sharesPhoneWith: `${other.firstName} ${other.lastName ?? ""}`.trim() } : {};
}

/**
 * A database failure as the salon can read it: it used to be Prisma's own
 * text, in English (O8). The detail is logged.
 */
export function dbErrorMessage(err: unknown, kind: "client" | "service" | "appointment"): string {
  const e = err as { code?: string; meta?: { target?: unknown } };
  if (e?.code === "P2002") {
    const target = String(e.meta?.target ?? "");
    if (/email/i.test(target)) return t("dataimport.database.emailTaken");
    if (kind === "service") return t("dataimport.database.serviceNameTaken");
    return t("dataimport.database.duplicate");
  }
  if (e?.code === "P2000") return t("dataimport.database.tooLong");
  if (e?.code === "P2003" || e?.code === "P2025") {
    return kind === "appointment"
      ? t("dataimport.database.appointmentRelationGone")
      : t("dataimport.database.relationGone");
  }
  return t("dataimport.database.rowNotSaved");
}

/** The file-wide notices (see ReadInfo): its dates, or its birth dates, were read month first. */
function readWarnings(info: ReadInfo, what: "dates" | "birthDates"): string[] {
  if (!info.monthFirst) return [];
  return [what === "birthDates" ? t("dataimport.warning.monthFirstBirthDates") : t("dataimport.warning.monthFirstDates")];
}

/** Columns of the file nothing was read from, so the salon can rename the one it needs. */
function unusedWarnings(kind: FileKind, rows: Record<string, unknown>[]): string[] {
  const names = unusedColumns(kind, rows);
  if (names.length === 0) return [];
  return [t("dataimport.warning.unusedColumns", { columns: columnList(names) })];
}

/** «Código», «Alta»…: at most ten, each cut short. */
function columnList(names: string[]): string {
  const shown = names.slice(0, 10).map((n) => `«${n.length > 40 ? `${n.slice(0, 40)}…` : n}»`);
  return shown.join(", ") + (names.length > 10 ? "…" : "");
}

/** "10:30" -> 630. */
function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

/** "10:30" + 45 -> "11:15" (wraps past midnight). */
function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = (h * 60 + m + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * Imports clients, services and appointments from a CSV or an .xlsx (see
 * spreadsheet.ts): KiraRoom's template or another program's export (see
 * columns.ts). Every import can be previewed first (dry run) and leaves an
 * ImportJob row.
 *
 * Clients are matched against the salon's existing ones and against earlier
 * rows of the same file by email or by phone (last nine digits), so an
 * export with the same person twice, or a client already in KiraRoom, is not
 * duplicated. A client with neither is taken too, by her name and with her
 * notes: she used to be refused, and an allergy went with her. Services are
 * matched by name.
 */
@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);

  constructor(
    private prisma: PrismaService,
    @Optional() private readonly consent?: ConsentService,
  ) {}

  // ---- Clients ------------------------------------------------------------

  async dryRunClients(tenantId: string, file: ImportFile, filename: string) {
    return this.importClients(tenantId, file, filename, true);
  }

  /** `actorId`: who imports (kept on the marketing refusals the file records). */
  async commitClients(tenantId: string, file: ImportFile, filename: string, actorId?: string) {
    return this.importClients(tenantId, file, filename, false, actorId);
  }

  private async importClients(
    tenantId: string,
    file: ImportFile,
    filename: string,
    dryRun: boolean,
    actorId?: string,
  ) {
    const { rows: raw, numbers } = await this.readRows(file, "clients");
    const country = await this.tenantCountry(tenantId);
    const info: ReadInfo = {};
    const rows = readClientRows(raw, country, info);
    const unused = unusedWarnings("clients", raw);
    // The sum at the end of the list is not a client.
    const totals = rows.filter(isTotalsRow).length;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (isTotalsRow(rows[i])) for (const list of [rows, raw, numbers]) list.splice(i, 1);
    }
    const { index: known, byName } = await this.clientIndex(tenantId);
    // The file's earlier rows, the same way.
    const seen: ClientIndex = new Map();
    // Rows with no email or phone, by name and notes, and every name so far.
    const seenNoContact = new Set<string>();
    const seenNames = new Set<string>();
    let withoutContact = 0;
    const preview: PreviewRow[] = [];
    const errors: ImportError[] = [];
    let created = 0;
    let updated = 0;
    let skipped = 0;
    let marketingRefusals = 0;
    const tally: Record<PreviewRow["status"], number> = { ok: 0, update: 0, duplicate: 0, invalid: 0, skip: 0 };

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowIndex = numbers[i];
      const rowErrors = clientRowErrors(row, info.birthDateColumn ? String(raw[i][info.birthDateColumn] ?? "").trim() : undefined);
      const keys = contactKeys(row);
      // The same person: the same email, or the same phone AND the same
      // name. A mother who gives her phone for her daughter is two clients
      // (O7): the second row used to be dropped as "Ya existe".
      // With neither, only a client that has neither, of the same full name,
      // is her (the same file twice adds nothing). One with a phone may be
      // somebody else: a file of her own, or her notes would be lost. The
      // salon's explicit "update" goes to the only one of that name.
      const noContact = hasNoContact(row);
      const name = wholeName(row);
      const namesakes = byName.get(name) ?? [];
      const noContactKey = `${name}|${row.notes ?? ""}`;
      const existing: ReturnType<typeof findClient> = noContact
        ? {
            id: (row.action === "update" && namesakes.length === 1 ? namesakes[0] : namesakes.find(hasNoContact))?.id,
          }
        : findClient(known, row);
      const repeated: ReturnType<typeof findClient> = noContact
        ? { id: seenNoContact.has(noContactKey) ? "repeated" : undefined }
        : findClient(seen, row);
      const existingId = existing.id;
      const sharesWith = existingId || repeated.id ? undefined : (existing.sharesPhoneWith ?? repeated.sharesPhoneWith);

      let status: PreviewRow["status"];
      if (rowErrors.length > 0) status = "invalid";
      else if (repeated.id) status = "duplicate";
      else if (existingId) status = row.action === "update" ? "update" : "duplicate";
      else status = "ok";
      if (!repeated.id) indexClient(seen, keys, { id: `row-${rowIndex}`, firstName: row.firstName, lastName: row.lastName });
      const nameTaken = namesakes.length > 0 || seenNames.has(name);
      if (noContact) seenNoContact.add(noContactKey);
      if (name) seenNames.add(name);
      if (noContact && status === "ok" && row.action !== "skip") withoutContact++;
      if (rowErrors.length > 0) errors.push({ row: rowIndex, fields: rowErrors, data: raw[i] });
      tally[status]++;
      // A "no" to advertising is recorded for the client the row is, new or
      // already in KiraRoom (not for a row left out on purpose, nor for the
      // same person's second row in the file: the first one decides).
      const refuses = row.marketing === "no" && status !== "invalid" && row.action !== "skip" && !repeated.id;
      const sharedNote = status === "ok" && sharesWith ? t("dataimport.note.sharedPhone", { name: sharesWith }) : undefined;
      const noContactNote =
        noContact && status === "ok"
          ? nameTaken
            ? t("dataimport.note.noContactNamesake")
            : t("dataimport.note.noContact")
          : undefined;
      const note =
        [sharedNote, noContactNote, refuses ? t("dataimport.note.marketingRefusal") : undefined].filter(Boolean).join(" · ") ||
        undefined;
      if (preview.length < 50) preview.push({ rowIndex, data: row, errors: rowErrors, status, existingId, note });

      if (dryRun || status === "invalid") continue;
      if (status === "duplicate" || row.action === "skip") {
        skipped++;
        if (refuses && existingId && (await this.recordMarketingRefusal(tenantId, existingId, actorId))) {
          marketingRefusals++;
        }
        continue;
      }
      try {
        let clientId: string;
        if (status === "update" && existingId) {
          // An empty cell keeps what the client has: an export with no
          // phone or birthday for her is not a reason to erase hers. Notes
          // are added to hers, not written over them.
          const current = await this.prisma.client.findFirst({
            where: { id: existingId, tenantId },
            select: { notes: true },
          });
          await this.prisma.client.update({
            where: { id: existingId },
            data: {
              firstName: row.firstName,
              ...(row.lastName ? { lastName: row.lastName } : {}),
              ...(row.phone ? { phone: row.phone } : {}),
              ...(row.dateOfBirth ? { dateOfBirth: new Date(row.dateOfBirth) } : {}),
              ...(row.notes ? { notes: mergeNotes(current?.notes, row.notes) } : {}),
              ...(row.email ? { email: row.email } : {}),
            },
          });
          clientId = existingId;
          updated++;
        } else {
          const client = await this.prisma.client.create({
            data: {
              tenantId,
              firstName: row.firstName,
              lastName: row.lastName,
              phone: row.phone ?? null,
              dateOfBirth: row.dateOfBirth ? new Date(row.dateOfBirth) : null,
              // Who she shares the phone with, so the salon knows why two
              // clients have the same number.
              notes: mergeNotes(row.notes, sharesWith ? `Comparte teléfono con ${sharesWith}.` : null),
              email: row.email ?? null,
              status: "active",
              source: "import",
            } as any,
            select: { id: true },
          });
          indexClient(known, keys, { id: client.id, firstName: row.firstName, lastName: row.lastName });
          clientId = client.id;
          created++;
        }
        if (refuses && (await this.recordMarketingRefusal(tenantId, clientId, actorId))) marketingRefusals++;
      } catch (err: any) {
        this.logger.warn(`import clients row ${rowIndex}: ${err?.message}`);
        errors.push({ row: rowIndex, fields: [{ col: t("dataimport.column.database"), msg: dbErrorMessage(err, "client") }], data: raw[i] });
      }
    }

    const result = await this.finish(tenantId, ImportType.clients, filename, dryRun, rows.length, preview, errors, tally, {
      created,
      updated,
      skipped,
    });
    const warnings = readWarnings(info, "birthDates");
    if (withoutContact > 0) warnings.push(t("dataimport.warning.noContact", { count: withoutContact }));
    warnings.push(...unused);
    if (totals > 0) warnings.push(t("dataimport.warning.totalsRow"));
    return { ...result, marketingRefusals, warnings };
  }

  /**
   * The old program says the client does not accept advertising: recorded
   * as her refusal of commercial communications, through the same consent
   * record as a "no" from her account, marked as recorded by the salon (who
   * imported). Campaigns then leave her out. Nothing is sent.
   *
   * A "yes" is not recorded: an acceptance is the client's own act, with
   * the wording she saw, and the file cannot show either. (Without a
   * record, email campaigns still reach existing clients, as before.)
   *
   * Never fails the import; returns whether it was recorded.
   */
  private async recordMarketingRefusal(tenantId: string, clientId: string, actorId?: string): Promise<boolean> {
    if (!this.consent) return false;
    try {
      await this.consent.recordMarketingChoice({
        tenantId,
        clientId,
        accepts: false,
        channel: "email",
        recordedBy: actorId ?? "import",
      });
      return true;
    } catch (err) {
      this.logger.warn(`marketing refusal of imported client ${clientId} not recorded: ${(err as Error).message}`);
      return false;
    }
  }

  /** The salon's clients by email and by phone (last nine digits), with their names; and by full name. */
  private async clientIndex(tenantId: string) {
    const clients = await this.prisma.client.findMany({
      where: { tenantId },
      select: { id: true, email: true, phone: true, firstName: true, lastName: true },
    });
    const index: ClientIndex = new Map();
    const byName = new Map<string, typeof clients>();
    for (const c of clients) {
      indexClient(index, contactKeys(c), c);
      byName.set(wholeName(c), [...(byName.get(wholeName(c)) ?? []), c]);
    }
    return { index, byName };
  }

  // ---- Services -----------------------------------------------------------

  async dryRunServices(tenantId: string, file: ImportFile, filename: string) {
    return this.importServices(tenantId, file, filename, true);
  }

  async commitServices(tenantId: string, file: ImportFile, filename: string) {
    return this.importServices(tenantId, file, filename, false);
  }

  private async importServices(tenantId: string, file: ImportFile, filename: string, dryRun: boolean) {
    const { rows: source, numbers } = await this.readRows(file, "services");
    const rows = readServiceRows(source);
    const existing = await this.prisma.service.findMany({ where: { tenantId }, select: { id: true, name: true } });
    const byName = new Map(existing.map((s) => [s.name.trim().toLowerCase(), s.id]));
    const seen = new Set<string>();
    const preview: PreviewRow[] = [];
    const errors: ImportError[] = [];
    let created = 0;
    let updated = 0;
    let skipped = 0;
    const tally: Record<PreviewRow["status"], number> = { ok: 0, update: 0, duplicate: 0, invalid: 0, skip: 0 };

    let salonCurrencyCached: string | undefined;
    for (let i = 0; i < rows.length; i++) {
      const { row, raw } = rows[i];
      const rowIndex = numbers[i];
      const rowErrors = serviceRowErrors(row, raw);
      const key = row.name.toLowerCase();
      const existingId = byName.get(key);
      let status: PreviewRow["status"];
      if (rowErrors.length > 0) status = "invalid";
      else if (seen.has(key)) status = "duplicate";
      else status = existingId ? "update" : "ok";
      seen.add(key);
      if (rowErrors.length > 0) errors.push({ row: rowIndex, fields: rowErrors, data: source[i] });
      tally[status]++;
      if (preview.length < 50) preview.push({ rowIndex, data: row, errors: rowErrors, status, existingId });

      if (dryRun || status === "invalid") continue;
      if (status === "duplicate") {
        skipped++;
        continue;
      }
      try {
        const data = {
          duration: row.duration!,
          price: new Prisma.Decimal(row.price!),
          category: row.category,
          ...(row.description ? { description: row.description } : {}),
        };
        if (existingId) {
          await this.prisma.service.update({ where: { id: existingId }, data });
          updated++;
        } else {
          const service = await this.prisma.service.create({
            data: { tenantId, name: row.name, currency: (salonCurrencyCached ??= await salonCurrencyById(this.prisma, tenantId)), ...data },
            select: { id: true },
          });
          byName.set(key, service.id);
          created++;
        }
      } catch (err: any) {
        this.logger.warn(`import services row ${rowIndex}: ${err?.message}`);
        errors.push({ row: rowIndex, fields: [{ col: t("dataimport.column.database"), msg: dbErrorMessage(err, "service") }], data: source[i] });
      }
    }

    const result = await this.finish(tenantId, ImportType.services, filename, dryRun, rows.length, preview, errors, tally, {
      created,
      updated,
      skipped,
    });
    return { ...result, warnings: unusedWarnings("services", source) };
  }

  // ---- Appointments -------------------------------------------------------

  async dryRunAppointments(tenantId: string, file: ImportFile, filename: string, options: AppointmentImportOptions = {}) {
    return this.importAppointments(tenantId, file, filename, true, options);
  }

  async commitAppointments(tenantId: string, file: ImportFile, filename: string, options: AppointmentImportOptions = {}) {
    return this.importAppointments(tenantId, file, filename, false, options);
  }

  /**
   * The salon's upcoming appointments from its previous program, so the
   * switch does not mean typing the agenda in again. Only future ones: the
   * past are history, not bookings. Each row is matched to a service and a
   * professional of the salon by name and to a client by email, phone or
   * name (a new client is created when none matches).
   *
   * Written straight to the database, not through the booking flow: the
   * clients already have these appointments, so no confirmation goes out,
   * and the agenda is copied as it was, without availability checks.
   * Reminders are sent as for any appointment unless the salon turns them off
   * (its old program may still be sending them).
   */
  private async importAppointments(
    tenantId: string,
    file: ImportFile,
    filename: string,
    dryRun: boolean,
    options: AppointmentImportOptions,
  ) {
    const { rows: source, numbers } = await this.readRows(file, "appointments");
    const info: ReadInfo = {};
    const rows = readAppointmentRows(source, await this.tenantCountry(tenantId), info);
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { timezone: true } });
    const timeZone = tenant?.timezone || "Europe/Madrid";
    const [services, professionals, clients, booked, locations] = await Promise.all([
      this.prisma.service.findMany({
        where: { tenantId, isActive: true },
        select: { id: true, name: true, duration: true, price: true, currency: true },
      }),
      this.prisma.professional.findMany({
        where: { tenantId, isActive: true },
        select: { id: true, firstName: true, lastName: true },
      }),
      this.prisma.client.findMany({
        where: { tenantId },
        select: { id: true, email: true, phone: true, firstName: true, lastName: true },
      }),
      // What is already in the agenda, so importing the same file twice adds nothing.
      this.prisma.appointment.findMany({
        where: {
          tenantId,
          scheduledDate: { gte: new Date(Date.now() - 86_400_000) },
          status: { not: AppointmentStatus.cancelled },
        },
        select: {
          clientId: true,
          professionalId: true,
          scheduledDate: true,
          scheduledTime: true,
          duration: true,
          status: true,
          client: { select: { firstName: true, lastName: true } },
        },
      }),
      // Each professional's location, written on the appointment (multi-location report).
      dryRun ? Promise.resolve(new Map<string, string>()) : appointmentLocations(this.prisma, tenantId),
    ]);
    // By email, and by phone with the name (findClient): the clients this
    // file creates are added as it goes, so their other rows reuse them.
    const contacts: ClientIndex = new Map();
    for (const c of clients) indexClient(contacts, contactKeys(c), c);
    const byName = new Map<string, string[]>();
    // Known by name only (imported without email or phone): the appointment
    // that brings one of them completes her record (below).
    const noContact = new Map(clients.filter(hasNoContact).map((c) => [c.id, c]));
    for (const c of clients) {
      const key = nameKey(`${c.firstName} ${c.lastName ?? ""}`);
      byName.set(key, [...(byName.get(key) ?? []), c.id]);
    }
    const taken = new Set(booked.map((a) => slotKey(a.professionalId, a.scheduledDate, a.scheduledTime, a.clientId)));
    // Each professional's day: the agenda is copied as it was, so two visits
    // at once go in, but they are said (round 5, 5).
    const agenda = new Map<string, { from: number; to: number; who: string; time: string }[]>();
    const dayOf = (professionalId: string, date: Date | string) => slotKey(professionalId, date, "", "");
    const addToAgenda = (day: string, time: string, minutes: number, who: string) => {
      const from = minutesOf(time);
      agenda.set(day, [...(agenda.get(day) ?? []), { from, to: from + minutes, who, time }]);
    };
    for (const a of booked) {
      if (a.status === AppointmentStatus.no_show) continue;
      const who = `${a.client?.firstName ?? ""} ${a.client?.lastName ?? ""}`.trim();
      addToAgenda(dayOf(a.professionalId, a.scheduledDate), a.scheduledTime, a.duration, who);
    }
    const overlapping: number[] = [];
    // The same appointment twice in the file, by the client's name.
    const inFile = new Set<string>();
    // Clients this file creates, by name (for rows with no email or phone).
    const createdByName = new Map<string, string>();

    const preview: PreviewRow[] = [];
    const errors: ImportError[] = [];
    let created = 0;
    let skipped = 0;
    let newClients = 0;
    const tally: Record<PreviewRow["status"], number> = { ok: 0, update: 0, duplicate: 0, invalid: 0, skip: 0 };
    const now = Date.now();

    for (let i = 0; i < rows.length; i++) {
      const { row, raw } = rows[i];
      const rowIndex = numbers[i];
      const rowErrors: RowErrors = [];
      if (!row.date) rowErrors.push({ col: t("dataimport.column.date"), msg: raw.date ? t("dataimport.reason.dateUnknown") : t("dataimport.reason.dateMissing") });
      if (!row.time) rowErrors.push({ col: t("dataimport.column.time"), msg: raw.time ? t("dataimport.reason.timeUnknown") : t("dataimport.reason.timeMissing") });
      if (!row.firstName) rowErrors.push({ col: t("dataimport.column.client"), msg: t("dataimport.reason.clientNameMissing") });

      const serviceMatch = row.service ? nameMatches(row.service, services, (s) => [s.name]) : { items: [], exact: false };
      const serviceMatches = serviceMatch.items;
      const service = serviceMatches.length === 1 ? serviceMatches[0] : null;
      if (!row.service) rowErrors.push({ col: t("dataimport.column.service"), msg: t("dataimport.reason.serviceMissing") });
      else if (serviceMatches.length > 1) {
        rowErrors.push({ col: t("dataimport.column.service"), msg: ambiguous(row.service, serviceMatches.map((s) => s.name)) });
      } else if (!service) {
        rowErrors.push({ col: t("dataimport.column.service"), msg: t("dataimport.reason.serviceNoMatch", { name: row.service }) });
      }

      // With a single professional, a file with no such column is unambiguous.
      const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();
      const proMatches = row.professional
        ? nameCandidates(row.professional, professionals, (p) => [fullName(p), p.firstName])
        : professionals.length === 1
          ? professionals
          : [];
      const professional = proMatches.length === 1 ? proMatches[0] : null;
      if (proMatches.length > 1) {
        rowErrors.push({ col: t("dataimport.column.professional"), msg: ambiguous(row.professional, proMatches.map(fullName)) });
      } else if (!professional) {
        rowErrors.push({
          col: t("dataimport.column.professional"),
          msg: row.professional
            ? t("dataimport.reason.professionalNoMatch", { name: row.professional })
            : t("dataimport.reason.professionalMissing"),
        });
      }
      if (raw.duration && (!row.duration || row.duration < 5 || row.duration > 600)) {
        rowErrors.push({ col: t("dataimport.column.duration"), msg: t("dataimport.reason.durationUnknown") });
      }

      // The client: by email, or by phone when the name fits too (a phone
      // shared with a relative of another name is not hers; O7), then by
      // name if only one has it.
      const keys = contactKeys(row);
      const namesakes = byName.get(nameKey(row.clientName)) ?? [];
      const nameId = createdByName.get(nameKey(row.clientName)) ?? (namesakes.length === 1 ? namesakes[0] : undefined);
      // The name only when the row has no email or phone: a row whose
      // contact matches nobody is someone else with the same name (a new
      // client), not the one already called that.
      const match = keys.length > 0 ? findClient(contacts, row) : {};
      // ...unless the only one called that, name and surname, has no email or
      // phone at all: that is her, with the notes she was imported with.
      const incomplete =
        keys.length > 0 && !match.id && row.lastName
          ? namesakes.map((id) => noContact.get(id)).filter((c) => c !== undefined)
          : [];
      const completes = incomplete.length === 1 ? incomplete[0] : undefined;
      const clientId = keys.length > 0 ? (match.id ?? completes?.id) : nameId;

      let status: PreviewRow["status"];
      let note: string | undefined;
      const startsAt = row.date && row.time ? salonInstant(row.date, row.time, timeZone) : null;
      const key = professional && row.date && row.time && clientId ? slotKey(professional.id, row.date, row.time, clientId) : null;
      const fileKey =
        professional && row.date && row.time ? slotKey(professional.id, row.date, row.time, nameKey(row.clientName)) : null;
      if (row.cancelled) {
        status = "skip";
        note = t("dataimport.note.cancelledElsewhere");
      } else if (startsAt && startsAt.getTime() < now) {
        status = "skip";
        note = t("dataimport.note.alreadyPast");
      } else if (rowErrors.length > 0) {
        status = "invalid";
      } else if ((key && taken.has(key)) || (fileKey && inFile.has(fileKey))) {
        status = "duplicate";
      } else {
        status = "ok";
        const day = dayOf(professional!.id, row.date!);
        const from = minutesOf(row.time!);
        const minutes = row.duration ?? service!.duration;
        const clash = (agenda.get(day) ?? []).find((v) => v.from < from + minutes && from < v.to);
        if (clash) overlapping.push(rowIndex);
        addToAgenda(day, row.time!, minutes, row.clientName);
        const notes = [
          clash
            ? t("dataimport.note.overlaps", { professional: professional!.firstName, time: clash.time, name: clash.who })
            : null,
          !clientId
            ? match.sharesPhoneWith
              ? t("dataimport.note.newClientSharedPhone", { name: match.sharesPhoneWith })
              : t("dataimport.note.newClient")
            : null,
          completes ? t("dataimport.note.joinedToNoContact", { name: `${completes.firstName} ${completes.lastName ?? ""}`.trim() }) : null,
          // "Corte" taken as "Corte y peinado": said, so it can be checked (O16).
          service && !serviceMatch.exact ? t("dataimport.note.joinedToService", { service: service.name }) : null,
        ].filter(Boolean);
        note = notes.length > 0 ? notes.join(" · ") : undefined;
      }
      if (key) taken.add(key);
      if (fileKey) inFile.add(fileKey);
      if (status === "ok" && completes) {
        noContact.delete(completes.id);
        indexClient(contacts, keys, completes);
      }
      if (status === "ok" && !clientId) {
        newClients++;
        // The dry run creates nothing, but the client's next rows are not new.
        if (dryRun) {
          createdByName.set(nameKey(row.clientName), "(nuevo)");
          indexClient(contacts, keys, { id: "(nuevo)", firstName: row.firstName, lastName: row.lastName });
        }
      }
      if (status === "invalid") errors.push({ row: rowIndex, fields: rowErrors, data: source[i] });
      tally[status]++;
      if (preview.length < 50) {
        preview.push({
          rowIndex,
          data: {
            date: row.date,
            time: row.time,
            clientName: row.clientName,
            service: service?.name ?? row.service,
            professional: professional ? `${professional.firstName} ${professional.lastName}`.trim() : row.professional,
          },
          errors: status === "invalid" ? rowErrors : [],
          status,
          note,
        });
      }

      if (dryRun || status !== "ok") {
        if (!dryRun && (status === "skip" || status === "duplicate")) skipped++;
        continue;
      }
      try {
        let id = clientId;
        if (completes) {
          await this.prisma.client.update({
            where: { id: completes.id },
            data: { ...(row.email ? { email: row.email } : {}), ...(row.phone ? { phone: row.phone } : {}) },
          });
        }
        if (!id) {
          const client = await this.prisma.client.create({
            data: {
              tenantId,
              firstName: row.firstName,
              lastName: row.lastName,
              email: row.email ?? null,
              phone: row.phone ?? null,
              status: "active",
              source: "import",
            } as any,
            select: { id: true },
          });
          id = client.id;
          createdByName.set(nameKey(row.clientName), id);
          indexClient(contacts, keys, { id, firstName: row.firstName, lastName: row.lastName });
        }
        const duration = row.duration ?? service!.duration;
        const price = row.price ?? Number(service!.price);
        const remindersOff = options.sendReminders === false;
        await this.prisma.appointment.create({
          data: {
            tenantId,
            clientId: id,
            serviceId: service!.id,
            professionalId: professional!.id,
            locationId: locations.get(professional!.id) ?? null,
            scheduledDate: new Date(row.date!),
            scheduledTime: row.time!,
            startTime: startsAt,
            duration,
            endTime: addMinutes(row.time!, duration),
            status: AppointmentStatus.confirmed,
            price: new Prisma.Decimal(price),
            totalAmount: Math.round(price * 100), // cents, as insertAppointment stores it
            currency: service!.currency,
            // What it was booked at: the other program's price and length
            // when the file has them (appointment-snapshot.ts).
            serviceName: service!.name,
            servicePrice: new Prisma.Decimal(price),
            serviceDuration: duration,
            paymentStatus: PaymentStatus.pending,
            notes: row.notes ?? null,
            internalNotes: `Importada de ${filename}`,
            source: AppointmentSource.staff,
            reminder24hSent: remindersOff,
            reminder1hSent: remindersOff,
          },
        });
        created++;
      } catch (err: any) {
        this.logger.warn(`import appointments row ${rowIndex}: ${err?.message}`);
        errors.push({
          row: rowIndex,
          fields: [{ col: t("dataimport.column.database"), msg: dbErrorMessage(err, "appointment") }],
          data: source[i],
        });
      }
    }

    const result = await this.finish(tenantId, ImportType.appointments, filename, dryRun, rows.length, preview, errors, tally, {
      created,
      updated: 0,
      skipped,
    });
    const warnings = [...readWarnings(info, "dates"), ...unusedWarnings("appointments", source)];
    if (overlapping.length > 0) {
      const shown = overlapping.slice(0, 15).join(", ") + (overlapping.length > 15 ? "…" : "");
      warnings.push(t("dataimport.warning.overlaps", { count: overlapping.length, rows: shown }));
    }
    return { ...result, newClients, warnings };
  }

  // ---- Shared -------------------------------------------------------------

  private async finish(
    tenantId: string,
    type: ImportType,
    filename: string,
    dryRun: boolean,
    totalRows: number,
    preview: PreviewRow[],
    errors: ImportError[],
    tally: Record<PreviewRow["status"], number>,
    counts: { created: number; updated: number; skipped: number },
  ) {
    const invalidCount = errors.length;
    const job = await this.prisma.importJob.create({
      data: {
        tenantId,
        type,
        status: ImportStatus.completed,
        filename,
        totalRows,
        successRows: dryRun ? tally.ok + tally.update : counts.created + counts.updated,
        errorRows: invalidCount,
        // The reasons only: the rows themselves (client data) are not kept.
        errors: errors.map(({ row, fields }) => ({ row, fields })) as any,
        dryRun,
        completedAt: new Date(),
      },
    });
    return {
      jobId: job.id,
      filename,
      preview,
      stats: {
        totalRows,
        okCount: tally.ok,
        updateCount: tally.update,
        duplicateCount: tally.duplicate,
        invalidCount,
        skipCount: tally.skip,
      },
      errors,
      // Commit results (zero on a dry run).
      totalRows,
      successRows: counts.created + counts.updated,
      createdRows: counts.created,
      updatedRows: counts.updated,
      skippedRows: counts.skipped,
      errorRows: invalidCount,
    };
  }

  async listJobs(tenantId: string) {
    return this.prisma.importJob.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
  }

  getClientTemplate(): string {
    return [
      "Nombre,Apellidos,Teléfono,Email,Fecha de nacimiento,Notas",
      "María,García López,612 345 678,maria@example.com,12/05/1990,Prefiere las mañanas",
      "Pedro,Ruiz,698 765 432,,,",
    ].join("\n");
  }

  getServiceTemplate(): string {
    return [
      "Servicio,Duración,Precio,Categoría,Descripción",
      "Corte mujer,45 min,25,Peluquería,Lavado y corte",
      "Manicura semipermanente,1 h,22,Uñas,",
    ].join("\n");
  }

  private async tenantCountry(tenantId: string): Promise<string> {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { country: true } });
    return (tenant?.country || "ES").toUpperCase();
  }

  /** The file's rows, header text -> cell text, whether it came as CSV or .xlsx. */
  private async readRows(file: ImportFile, kind: FileKind): Promise<Table> {
    let table: Table;
    if (typeof file === "string") table = this.parseCsv(file, kind);
    else {
      try {
        table = await readXlsx(file.xlsx, (names) => headerScore(kind, names));
      } catch (err) {
        if (err instanceof SpreadsheetError) throw new BadRequestException(err.message);
        throw err;
      }
    }
    if (table.rows.length === 0) throw new BadRequestException(t("dataimport.error.fileEmpty"));
    // Said once, with the columns there are, instead of "Falta el nombre" on every row.
    if (!hasMainColumn(kind, table.rows)) {
      const columns = columnList(Object.keys(table.rows[0]));
      throw new BadRequestException(
        kind === "clients"
          ? t("dataimport.error.mainColumnMissing.clients", { columns })
          : kind === "services"
            ? t("dataimport.error.mainColumnMissing.services", { columns })
            : t("dataimport.error.mainColumnMissing.appointments", { columns }),
      );
    }
    return table;
  }

  private parseCsv(csvText: string, kind: FileKind): Table {
    if (!csvText || !csvText.trim()) {
      throw new BadRequestException(t("dataimport.error.fileEmpty"));
    }
    const score = (names: string[]) => headerScore(kind, names);
    // Strip a UTF-8 BOM (Excel adds one).
    const text = csvText.replace(/^\uFEFF/, "").trimEnd();
    const parse = (delimiter: string, preview = 0): TableRow[] => {
      const result = Papa.parse<string[]>(text, { delimiter, preview, skipEmptyLines: false });
      if (result.errors?.length && !preview) {
        this.logger.warn(`CSV parse warnings: ${JSON.stringify(result.errors.slice(0, 5))}`);
      }
      return (result.data ?? [])
        .map((values, i) => ({
          n: i + 1,
          // Each cell cut as the Excel path cuts them (spreadsheet.ts): a 4 MB
          // "name" used to reach the database.
          cells: new Map(
            values.map((v, col) => [col, (v ?? "").trim().slice(0, MAX_CELL_CHARS)] as const).filter(([, v]) => v),
          ),
        }))
        .filter((r) => r.cells.size > 0);
    };
    // The delimiter is the one that makes a header of some row; a title above
    // it, or a comma inside the names, misleads papaparse's own guess ("").
    let delimiter = "";
    let best = 0;
    for (const d of [";", ",", "\t", "|"]) {
      const head = parse(d, HEADER_SEARCH_ROWS * 2);
      if (head.length === 0) continue;
      const s = score([...head[headerPosition(head, score)].cells.values()]);
      if (s > best) [best, delimiter] = [s, d];
    }
    const all = parse(delimiter);
    if (all.length === 0) return { rows: [], numbers: [] };
    const at = headerPosition(all, score);
    const names = columnNames(all[at]);
    const table: Table = { rows: [], numbers: [] };
    for (const row of all.slice(at + 1)) {
      const named = namedRow(row, names);
      if (!named) continue;
      table.rows.push(named);
      table.numbers.push(row.n);
    }
    if (table.rows.length > MAX_ROWS) throw new BadRequestException(t("dataimport.error.tooManyRows"));
    return table;
  }
}
