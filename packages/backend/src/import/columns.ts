import { PHONE_PATTERN, normalizePhone } from "../common/phone";
import { clientText as t } from "../translations/client-texts";

/**
 * Reading other programs' exports.
 *
 * The importer only understood its own template (firstName, lastName,
 * email...): an export from Booksy, Treatwell, Fresha or a salon's Excel,
 * with "Nombre", "Apellidos", "Móvil", did not import a single row. It also
 * required an email, which most salons do not have for every client, and an
 * E.164 phone, so "600 11 22 33" was invalid.
 *
 * Headers are matched after lower-casing and removing accents, spaces and
 * punctuation, against the usual names in Spanish and English.
 */

export function headerKey(h: string): string {
  return h
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

const CLIENT_ALIASES: Record<string, string[]> = {
  firstName: ["firstname", "nombre", "nombres", "givenname", "primernombre"],
  lastName: ["lastname", "apellido", "apellidos", "surname", "familyname"],
  fullName: ["fullname", "nombrecompleto", "nombreyapellidos", "cliente", "clienta", "client", "customer", "name"],
  phone: ["phone", "telefono", "telefonomovil", "movil", "mobile", "mobilephone", "celular", "tel", "phonenumber", "numerodetelefono", "whatsapp"],
  email: ["email", "mail", "correo", "correoelectronico", "emailaddress"],
  dateOfBirth: ["dateofbirth", "birthdate", "birthday", "fechadenacimiento", "nacimiento", "cumpleanos", "fechanacimiento", "fechanac", "fechadenac", "fecnac", "fnac", "fnacimiento", "fecnacimiento", "fechacumpleanos", "fechadecumpleanos", "cumple", "dob"],
  notes: ["notes", "note", "notas", "nota", "observaciones", "comentarios", "comments"],
  gender: ["gender", "genero", "sexo"],
  marketing: [
    "aceptapublicidad",
    "publicidad",
    "lopd",
    "rgpd",
    "comunicacionescomerciales",
    "aceptacomunicacionescomerciales",
    "aceptacomunicaciones",
    "comunicaciones",
    "newsletter",
    "aceptanewsletter",
    "marketing",
    "aceptamarketing",
    "consentimientomarketing",
    "consentimientopublicidad",
    "aceptapromociones",
    "promociones",
    "acceptsmarketing",
    "marketingconsent",
    "marketingoptin",
    "optin",
  ],
  action: ["action"],
};

const SERVICE_ALIASES: Record<string, string[]> = {
  name: ["name", "nombre", "servicio", "service", "nombredelservicio", "servicename", "tratamiento"],
  duration: ["duration", "duracion", "minutos", "minutes", "tiempo", "duracionmin", "durationmin"],
  price: ["price", "precio", "pvp", "importe", "tarifa", "precioeur", "priceeur"],
  category: ["category", "categoria", "familia", "tipo", "type", "grupo"],
  description: ["description", "descripcion", "detalle", "detalles"],
};

/** Which column of the file holds each field. */
function mapColumns(headers: string[], aliases: Record<string, string[]>): Record<string, string> {
  const found: Record<string, string> = {};
  for (const h of headers) {
    const key = headerKey(h);
    for (const [field, names] of Object.entries(aliases)) {
      if (!found[field] && names.includes(key)) found[field] = h;
    }
  }
  return found;
}

/** What a file is imported as: which names its columns may have. */
export type FileKind = "clients" | "services" | "appointments";

const aliasesOf = (kind: FileKind) =>
  kind === "clients" ? CLIENT_ALIASES : kind === "services" ? SERVICE_ALIASES : APPOINTMENT_ALIASES;

/** How many of the import's fields these names are: how the header is told from a title above it (table.ts). */
export function headerScore(kind: FileKind, names: string[]): number {
  return Object.keys(mapColumns(names, aliasesOf(kind))).length;
}

/** Whether the file has the column no row can do without: the client's or the service's name, or the date. */
export function hasMainColumn(kind: FileKind, rows: Record<string, unknown>[]): boolean {
  const cols = mapColumns(Object.keys(rows[0] ?? {}), aliasesOf(kind));
  if (kind === "clients") return !!(cols.firstName || cols.fullName);
  return !!(kind === "services" ? cols.name : cols.date);
}

/**
 * The columns with something in them that no field takes. "Fecha nac." was
 * one, and a salon lost every birthday without a word (round 5, 4).
 */
export function unusedColumns(kind: FileKind, rows: Record<string, unknown>[]): string[] {
  const names = Object.keys(rows[0] ?? {});
  const used = new Set(Object.values(mapColumns(names, aliasesOf(kind))));
  return names.filter((n) => !used.has(n) && rows.some((r) => cell(r, n)));
}

/**
 * A whole name in one cell: "Inés García Martín", or surnames first with a
 * comma, "GARCÍA MARTÍN, Inés", as many programs list them. The comma was
 * not read, so she was called "GARCÍA", and her appointments, written the
 * other way round, made a second client of her (round 5, 1).
 */
export function splitName(whole: string): { firstName: string; lastName: string } {
  const comma = whole.indexOf(",");
  if (comma > 0) {
    const lastName = whole.slice(0, comma).trim().replace(/\s+/g, " ");
    const firstName = whole.slice(comma + 1).trim().replace(/\s+/g, " ");
    if (firstName && lastName) return { firstName, lastName };
  }
  const parts = whole.replace(/,/g, " ").split(/\s+/).filter(Boolean);
  return { firstName: parts.shift() ?? "", lastName: parts.join(" ") };
}

/** The sum some programs add at the end ("TOTAL CLIENTES: 615"): not a person (round 5, 16). */
export function isTotalsRow(row: { firstName: string; lastName?: string; phone?: string; email?: string }): boolean {
  if (row.phone || row.email) return false;
  const whole = `${row.firstName} ${row.lastName ?? ""}`.trim();
  return /^(sub)?total(es)?\b\s*[:=]?\s*((de|n[uú]mero|registros?|client[ea]s?|filas?)\b\s*[:=]?\s*)*[\d.,]*$/i.test(whole);
}

const cell = (row: Record<string, unknown>, col?: string) => (col ? String(row[col] ?? "").trim() : "");

export interface ClientRow {
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  dateOfBirth?: string;
  gender?: string;
  notes?: string;
  /**
   * What the old program's "acepta publicidad" / LOPD column says: "no" is
   * a refusal of commercial communications, recorded with the client;
   * "yes" is kept here only (see ImportService.recordMarketingRefusal).
   * Undefined: no such column, or a value that is neither.
   */
  marketing?: "yes" | "no";
  action: "insert" | "update" | "skip";
}

/** What reading a file found out about it as a whole. */
export interface ReadInfo {
  /** Its dates are month/day (an export in US English) and were read so (monthFirstDates). */
  monthFirst?: boolean;
  /** The birth date's column, to say which of its dates were not understood. */
  birthDateColumn?: string;
}

export function readClientRows(rows: Record<string, unknown>[], country = "ES", info: ReadInfo = {}): ClientRow[] {
  const cols = mapColumns(Object.keys(rows[0] ?? {}), CLIENT_ALIASES);
  const monthFirst = monthFirstDates(rows.map((r) => cell(r, cols.dateOfBirth)));
  info.monthFirst = monthFirst;
  info.birthDateColumn = cols.dateOfBirth;
  // A single "Nombre" column with no "Apellidos" next to it is the full name.
  const fullNameCol = cols.fullName ?? (!cols.lastName ? cols.firstName : undefined);
  return rows.map((row) => {
    let firstName = cell(row, cols.firstName);
    let lastName = cell(row, cols.lastName);
    if (fullNameCol) ({ firstName, lastName } = splitName(cell(row, fullNameCol)));
    const rawPhone = cell(row, cols.phone);
    const action = cell(row, cols.action).toLowerCase();
    return {
      firstName,
      lastName,
      email: cell(row, cols.email).toLowerCase() || undefined,
      phone: rawPhone ? normalizePhone(rawPhone, country) : undefined,
      dateOfBirth: parseDate(cell(row, cols.dateOfBirth), monthFirst),
      gender: cell(row, cols.gender) || undefined,
      notes: cell(row, cols.notes) || undefined,
      marketing: parseYesNo(cell(row, cols.marketing)),
      action: action === "update" || action === "skip" ? action : "insert",
    };
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * "Sí" / "No" as other programs write them: si, sí, s, x, yes, true, 1,
 * acepta... / no, n, false, 0, no acepta, rechaza, baja... Anything else
 * (blank, "pendiente") is undefined: not a choice.
 */
export function parseYesNo(value: string): "yes" | "no" | undefined {
  const v = headerKey(value);
  if (!v) return undefined;
  if (/^(no|n|false|falso|0|noacepta|noaceptado|noautoriza|rechaza|rechazado|baja|dadodebaja|optout)$/.test(v)) return "no";
  if (/^(si|s|yes|y|x|true|verdadero|1|acepta|aceptado|autoriza|autorizado|optin)$/.test(v)) return "yes";
  return undefined;
}

export function clientRowErrors(row: ClientRow, rawDate?: string): { col: string; msg: string }[] {
  const errors: { col: string; msg: string }[] = [];
  if (!row.firstName) errors.push({ col: t("dataimport.column.name"), msg: t("dataimport.reason.nameMissing") });
  if (row.email && !EMAIL_RE.test(row.email)) errors.push({ col: t("dataimport.column.email"), msg: t("dataimport.reason.emailInvalid") });
  if (row.phone && !PHONE_PATTERN.test(row.phone)) errors.push({ col: t("dataimport.column.phone"), msg: t("dataimport.reason.phoneInvalid") });
  if (rawDate && !row.dateOfBirth) errors.push({ col: t("dataimport.column.birthDate"), msg: t("dataimport.reason.dateUnknown") });
  return errors;
}

/**
 * yyyy-mm-dd, dd/mm/yyyy, dd-mm-yyyy or dd.mm.yyyy -> yyyy-mm-dd. With
 * `monthFirst`, the day-month forms are read mm/dd/yyyy instead.
 */
export function parseDate(value: string, monthFirst = false): string | undefined {
  if (!value) return undefined;
  let m = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = value.match(DAY_MONTH_YEAR))) {
    [d, mo, y] = monthFirst ? [Number(m[2]), Number(m[1]), Number(m[3])] : [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 100) y += y > 30 ? 1900 : 2000;
  } else return undefined;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return undefined;
  return date.toISOString().slice(0, 10);
}

const DAY_MONTH_YEAR = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/;

/**
 * Whether a column's dates are month/day: none has its first number over 12
 * (so none is clearly a day) and some have the second one over 12 (which
 * can only be a day). An export in US English ("11/05/2026" for 5 November)
 * was read as 11 May, and the appointment dropped as past, without a word
 * (O16). A date and time in one cell is judged by its date.
 */
export function monthFirstDates(values: string[]): boolean {
  let secondOver12 = false;
  for (const raw of values) {
    const m = (raw ?? "").trim().split(/[\sT]+/)[0].match(DAY_MONTH_YEAR);
    if (!m) continue;
    if (Number(m[1]) > 12) return false;
    if (Number(m[2]) > 12) secondOver12 = true;
  }
  return secondOver12;
}

export interface ServiceRow {
  name: string;
  duration?: number;
  price?: number;
  category: "hair" | "nails" | "facial" | "massage" | "body" | "other";
  description?: string;
}

export function readServiceRows(rows: Record<string, unknown>[]): { row: ServiceRow; raw: { duration: string; price: string } }[] {
  const cols = mapColumns(Object.keys(rows[0] ?? {}), SERVICE_ALIASES);
  return rows.map((r) => {
    const name = cell(r, cols.name);
    const rawDuration = cell(r, cols.duration);
    const rawPrice = cell(r, cols.price);
    return {
      row: {
        name,
        duration: parseDuration(rawDuration),
        price: parsePrice(rawPrice),
        category: categoryFor(`${cell(r, cols.category)} ${name}`),
        description: cell(r, cols.description) || undefined,
      },
      raw: { duration: rawDuration, price: rawPrice },
    };
  });
}

export function serviceRowErrors(row: ServiceRow, raw: { duration: string; price: string }): { col: string; msg: string }[] {
  const errors: { col: string; msg: string }[] = [];
  if (!row.name) errors.push({ col: t("dataimport.column.name"), msg: t("dataimport.reason.serviceNameMissing") });
  if (!row.duration || row.duration < 5 || row.duration > 600) {
    errors.push({ col: t("dataimport.column.duration"), msg: raw.duration ? t("dataimport.reason.durationUnknown") : t("dataimport.reason.durationMissing") });
  }
  if (row.price === undefined || row.price < 0) {
    errors.push({ col: t("dataimport.column.price"), msg: raw.price ? t("dataimport.reason.priceUnknown") : t("dataimport.reason.priceMissing") });
  }
  return errors;
}

/** "45", "45 min", "1h", "1 h 30 min", "1:30", "90'" -> minutes. */
export function parseDuration(value: string): number | undefined {
  const v = value.toLowerCase().replace(",", ".").trim();
  if (!v) return undefined;
  let m = v.match(/^(\d{1,2}):(\d{2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const hours = v.match(/(\d+(?:\.\d+)?)\s*h/);
  const mins = v.match(/(\d+)\s*(?:m|min|mins|minutos|minutes|')(?![a-z])/);
  if (hours || mins) return Math.round((hours ? Number(hours[1]) * 60 : 0) + (mins ? Number(mins[1]) : 0));
  m = v.match(/^(\d+)$/);
  return m ? Number(m[1]) : undefined;
}

/** "25", "25,50", "25.50 €", "€ 1.200,00" -> euros. */
export function parsePrice(value: string): number | undefined {
  let v = value.replace(/[€\s]|eur/gi, "");
  if (!v) return undefined;
  if (/,\d{1,2}$/.test(v)) v = v.replace(/\./g, "").replace(",", ".");
  else v = v.replace(/,/g, "");
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
}

const CATEGORY_WORDS: [ServiceRow["category"], RegExp][] = [
  ["nails", /u[nñ]a|manicura|pedicura|nail|gel|semipermanente|acrilic/],
  ["massage", /masaje|massage|drenaje|quiromasaje/],
  ["facial", /facial|cara|rostro|cejas|pesta[nñ]as|limpieza de cutis|microblading|lifting/],
  ["body", /corporal|depila|cera|laser|l[aá]ser|body|presoterapia|anticelul/],
  ["hair", /pelo|cabello|corte|color|tinte|mechas|peinado|brushing|keratina|alisado|barba|afeitado|hair|balayage|recogido|permanente/],
];

export function categoryFor(text: string): ServiceRow["category"] {
  const t = text.toLowerCase();
  for (const [category, re] of CATEGORY_WORDS) if (re.test(t)) return category;
  return "other";
}

// ---- Appointments -----------------------------------------------------------

const APPOINTMENT_ALIASES: Record<string, string[]> = {
  date: ["date", "fecha", "dia", "day", "fechacita", "fechadelacita", "appointmentdate", "fechayhora", "fechahora", "datetime", "startdate"],
  time: ["time", "hora", "horainicio", "horadeinicio", "inicio", "horacita", "starttime", "start", "desde"],
  fullName: ["cliente", "clienta", "client", "customer", "nombrecliente", "nombreclienta", "nombredelcliente", "nombredelaclienta", "clientname", "customername", "nombrecompleto", "fullname"],
  firstName: ["nombre", "firstname"],
  lastName: ["apellidos", "apellido", "lastname", "surname"],
  phone: CLIENT_ALIASES.phone,
  email: CLIENT_ALIASES.email,
  service: ["servicio", "service", "servicios", "services", "tratamiento", "nombredelservicio", "servicename"],
  professional: ["profesional", "professional", "empleado", "empleada", "employee", "staff", "estilista", "trabajador", "trabajadora", "recurso", "resource", "atendidopor", "staffmember", "peluquero", "peluquera"],
  duration: SERVICE_ALIASES.duration,
  price: SERVICE_ALIASES.price,
  notes: CLIENT_ALIASES.notes,
  status: ["estado", "status"],
};

export interface AppointmentRow {
  date?: string; // yyyy-mm-dd
  time?: string; // HH:MM
  clientName: string;
  firstName: string;
  lastName: string;
  phone?: string;
  email?: string;
  service: string;
  professional: string;
  duration?: number;
  price?: number;
  notes?: string;
  /** The other program marked it cancelled or a no-show. */
  cancelled: boolean;
}

export function readAppointmentRows(
  rows: Record<string, unknown>[],
  country = "ES",
  info: ReadInfo = {},
): { row: AppointmentRow; raw: { date: string; time: string; duration: string; price: string } }[] {
  const cols = mapColumns(Object.keys(rows[0] ?? {}), APPOINTMENT_ALIASES);
  const monthFirst = monthFirstDates(rows.map((r) => cell(r, cols.date)));
  info.monthFirst = monthFirst;
  // "Nombre" with no "Apellidos" next to it is the client's full name.
  const fullNameCol = cols.fullName ?? (!cols.lastName ? cols.firstName : undefined);
  return rows.map((r) => {
    let firstName = cell(r, cols.firstName);
    let lastName = cell(r, cols.lastName);
    if (fullNameCol) ({ firstName, lastName } = splitName(cell(r, fullNameCol)));
    // "05/10/2026 10:30" in one column, or date and time apart.
    const rawDate = cell(r, cols.date);
    const [datePart, ...rest] = rawDate.split(/[\sT]+/);
    const rawTime = cell(r, cols.time) || rest.join(" ");
    const rawPhone = cell(r, cols.phone);
    const rawDuration = cell(r, cols.duration);
    const rawPrice = cell(r, cols.price);
    return {
      row: {
        date: parseDate(datePart ?? "", monthFirst),
        time: parseTime(rawTime),
        clientName: [firstName, lastName].filter(Boolean).join(" "),
        firstName,
        lastName,
        phone: rawPhone ? normalizePhone(rawPhone, country) : undefined,
        email: cell(r, cols.email).toLowerCase() || undefined,
        service: cell(r, cols.service),
        professional: cell(r, cols.professional),
        duration: parseDuration(rawDuration),
        price: parsePrice(rawPrice),
        notes: cell(r, cols.notes) || undefined,
        cancelled: /cancel|anulad|no.?show|no.?present|no.?vino|ausente/i.test(cell(r, cols.status)),
      },
      raw: { date: rawDate, time: rawTime, duration: rawDuration, price: rawPrice },
    };
  });
}

/** "10:30", "10.30", "10h30", "10:30:00", "9:00 AM", "10 h" -> "HH:MM". */
export function parseTime(value: string): string | undefined {
  const v = value.trim().toLowerCase();
  if (!v) return undefined;
  const m = v.match(/^(\d{1,2})(?:\s*[:.h]\s*(\d{2}))?(?::\d{2})?\s*(am|pm|a\.\s?m\.|p\.\s?m\.)?\s*h?$/);
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ampm = m[3]?.replace(/[.\s]/g, "");
  if (ampm === "pm" && h < 12) h += 12;
  if (ampm === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return undefined;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** Lower case, no accents, single spaces: how names are compared. */
export function nameKey(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9ñ ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The one item whose name matches: exactly, or else as the only one that
 * contains the text or is contained in it, or else the only one with all its
 * words. Null when none or ambiguous.
 */
export function matchByName<T>(text: string, items: T[], names: (item: T) => string[]): T | null {
  const found = nameCandidates(text, items, names);
  return found.length === 1 ? found[0] : null;
}

/** The items of the first rule that matches any (see matchByName); several = ambiguous. */
export function nameCandidates<T>(text: string, items: T[], names: (item: T) => string[]): T[] {
  return nameMatches(text, items, names).items;
}

/** nameCandidates, and whether they have exactly that name or matched it only in part. */
export function nameMatches<T>(text: string, items: T[], names: (item: T) => string[]): { items: T[]; exact: boolean } {
  const key = nameKey(text);
  if (!key) return { items: [], exact: false };
  const exact = items.filter((i) => names(i).some((n) => nameKey(n) === key));
  if (exact.length > 0) return { items: exact, exact: true };
  return { items: partialNameCandidates(key, items, names), exact: false };
}

function partialNameCandidates<T>(key: string, items: T[], names: (item: T) => string[]): T[] {
  const partial = items.filter((i) =>
    names(i).some((n) => {
      const k = nameKey(n);
      return k.length >= 3 && key.length >= 3 && (k.includes(key) || key.includes(k));
    }),
  );
  if (partial.length > 0) return partial;
  // Every word, in any order: "Corte mujer" is "Corte de cabello mujer".
  const words = key.split(" ").filter((w) => w.length >= 3);
  if (words.length === 0) return [];
  return items.filter((i) =>
    names(i).some((n) => {
      const other = nameKey(n).split(" ");
      return words.every((w) => other.includes(w));
    }),
  );
}

/**
 * Whether two people's names are the same person's, as a salon writes them:
 * the same first name (its first word), and the same first surname when
 * both have one ("María García" is "María García López"; "Lucía Pérez" is
 * not "Carmen Pérez"). Used to tell a client from a relative who shares her
 * phone (O7).
 */
export function sameName(
  a: { firstName?: string | null; lastName?: string | null },
  b: { firstName?: string | null; lastName?: string | null },
): boolean {
  const first = (s?: string | null) => nameKey(s ?? "").split(" ")[0] ?? "";
  if (!first(a.firstName) || first(a.firstName) !== first(b.firstName)) return false;
  const la = first(a.lastName);
  const lb = first(b.lastName);
  return !la || !lb || la === lb;
}
