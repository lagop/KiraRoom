import ExcelJS from "exceljs";
import { Readable } from "stream";
import { inflateRawSync } from "zlib";
import { HEADER_SEARCH_ROWS, HeaderScore, Table, TableRow, columnNames, headerPosition, namedRow } from "./table";
import { clientText as t } from "../translations/client-texts";

/**
 * Reading an .xlsx export as if it were the CSV.
 *
 * The importer only took CSV, so a salon whose previous program exports
 * Excel (or who keeps its clients in an Excel of its own) had to open it and
 * "save as CSV" first -- which on Windows also changes the encoding. The
 * first sheet is turned into exactly the rows the CSV path produces (header
 * text -> cell text), so columns.ts reads both the same way.
 *
 * Excel stores dates and times as numbers that ExcelJS hands over as Dates
 * (the wall-clock value, in UTC). They become the text the parsers already
 * understand: "2026-10-05", "10:30", or "2026-10-05 10:30" when the cell has
 * both -- and a duration formatted as a time ("1:30") reads as "01:30",
 * which parseDuration takes as 90 minutes.
 *
 * Memory (O2). An .xlsx is a zip, and `wb.xlsx.load` unzipped all of it in
 * memory before anything was counted: a 0.5 MB file whose cells unpack to
 * hundreds of MB took the backend to 1.6 GB, and at the 3.5 MB allowed
 * Node ran out of heap, for every salon. Now:
 *   1. the zip is checked first (checkZip): every entry is inflated with a
 *      hard output cap, so an entry over MAX_ENTRY_BYTES or a total over
 *      MAX_TOTAL_BYTES refuses the file whatever its headers claim; the
 *      reader then gets a zip rebuilt from what was checked (rebuildZip);
 *   2. the sheet is read with ExcelJS's streaming reader, row by row,
 *      stopping past MAX_ROWS;
 *   3. every cell is cut to MAX_CELL_CHARS.
 */

/** More rows than this is refused anyway (see ImportService); stop early. */
export const MAX_ROWS = 5000;
/** One file inside the .xlsx, uncompressed. */
export const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
/** All of them together, uncompressed. */
export const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
/** A cell's text past this is cut (a name, a phone or a note never needs more). */
export const MAX_CELL_CHARS = 1000;
/** A real export has a few dozen files inside; thousands is not a spreadsheet. */
const MAX_ENTRIES = 2000;

const tooBig = () => t("dataimport.error.excelTooBig");
const unreadable = () => t("dataimport.error.excelUnreadable");

/**
 * The first sheet's rows. `score` tells which of the first rows names the
 * columns (table.ts); without it, the first one does.
 */
export async function readXlsx(buffer: Buffer, score: HeaderScore = () => 0): Promise<Table> {
  const entries = checkZip(buffer);

  // The streaming reader needs the shared strings, styles and workbook
  // before the sheets. When a sheet comes first in the zip (ExcelJS itself
  // writes them so) it parks it in a temporary file and, intermittently,
  // reads it back with its text cells unresolved. So the sheets go last.
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([rebuildZip(entries)]), {
    sharedStrings: "cache",
    // Styles tell a date cell from a number (its format).
    styles: "cache",
    hyperlinks: "ignore",
    worksheets: "emit",
    entries: "emit",
  });
  // ExcelJS (4.4) reads the sheet names from xl/workbook.xml and fails on a
  // sheet seen before it. The names are not needed here: an empty model
  // until it is read.
  const r = reader as unknown as { model?: unknown };
  if (!r.model) r.model = {};

  // The first rows wait until it is known which of them names the columns.
  const waiting: TableRow[] = [];
  let names: Map<number, string> | null = null;
  const table: Table = { rows: [], numbers: [] };
  const take = (row: TableRow) => {
    const out = namedRow(row, names!);
    if (!out) return;
    table.rows.push(out);
    table.numbers.push(row.n);
    if (table.rows.length > MAX_ROWS) throw new SpreadsheetError(t("dataimport.error.tooManyRows"));
  };
  const settleHeader = () => {
    if (names || waiting.length === 0) return;
    const at = headerPosition(waiting, score);
    names = columnNames(waiting[at]);
    for (const row of waiting.splice(0).slice(at + 1)) take(row);
  };
  let sheets = 0;
  try {
    // Only the first sheet is read. The others are let through (the zip
    // check bounds them): leaving the reader half-way makes it fail.
    for await (const worksheet of reader) {
      const first = sheets++ === 0;
      for await (const row of worksheet as unknown as AsyncIterable<ExcelJS.Row>) {
        if (!first) continue;
        const cells = new Map<number, string>();
        row.eachCell({ includeEmpty: false }, (c, col) => {
          if (names && !names.has(col)) return;
          const text = cellText(c.value).trim();
          if (text) cells.set(col, text);
        });
        if (cells.size === 0) continue;
        const read = { n: row.number, cells };
        if (names) take(read);
        else if (waiting.push(read) >= HEADER_SEARCH_ROWS) settleHeader();
      }
    }
    settleHeader();
  } catch (err) {
    if (err instanceof SpreadsheetError) throw err;
    throw new SpreadsheetError(unreadable());
  }
  return table;
}

export class SpreadsheetError extends Error {}

/**
 * Walks the zip's central directory and inflates every entry with a hard
 * cap on its output, without keeping it: refuses the file when an entry
 * unpacks past MAX_ENTRY_BYTES or all of them past MAX_TOTAL_BYTES. The
 * sizes the headers declare are checked first (cheap), and the real ones
 * after, since a crafted file can declare anything.
 */
export function checkZip(buffer: Buffer): ZipEntry[] {
  const eocd = findEndOfCentralDirectory(buffer);
  if (eocd < 0) throw new SpreadsheetError(unreadable());
  const count = buffer.readUInt16LE(eocd + 10);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  // ZIP64 markers: no export of a salon's clients needs a 4 GB zip.
  if (count === 0xffff || cdOffset === 0xffffffff) throw new SpreadsheetError(tooBig());
  if (count > MAX_ENTRIES) throw new SpreadsheetError(tooBig());
  // The reader goes by the local headers: a zip that lists no entries can
  // still carry them, unchecked.
  if (count === 0) throw new SpreadsheetError(unreadable());

  const entries: ZipEntry[] = [];
  let declaredTotal = 0;
  let realTotal = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== 0x02014b50) throw new SpreadsheetError(unreadable());
    const centralStart = p;
    const flags = buffer.readUInt16LE(p + 8);
    if (flags & 0x01) throw new SpreadsheetError(unreadable()); // encrypted
    const method = buffer.readUInt16LE(p + 10);
    const crc = buffer.readUInt32LE(p + 16);
    const compressedSize = buffer.readUInt32LE(p + 20);
    const declared = buffer.readUInt32LE(p + 24);
    const nameLength = buffer.readUInt16LE(p + 28);
    const extraLength = buffer.readUInt16LE(p + 30);
    const commentLength = buffer.readUInt16LE(p + 32);
    const localOffset = buffer.readUInt32LE(p + 42);
    p += 46 + nameLength + extraLength + commentLength;
    const name = buffer.subarray(centralStart + 46, centralStart + 46 + nameLength);

    if (compressedSize === 0xffffffff || declared === 0xffffffff || localOffset === 0xffffffff) {
      throw new SpreadsheetError(tooBig());
    }
    declaredTotal += declared;
    if (declared > MAX_ENTRY_BYTES || declaredTotal > MAX_TOTAL_BYTES) throw new SpreadsheetError(tooBig());

    // The entry's data follows its local header (whose name and extra
    // lengths may differ from the central directory's).
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new SpreadsheetError(unreadable());
    }
    const dataStart =
      localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    if (dataStart + compressedSize > buffer.length) throw new SpreadsheetError(unreadable());
    const data = buffer.subarray(dataStart, dataStart + compressedSize);
    let real: number;
    if (method === 0) {
      real = data.length;
    } else if (method === 8) {
      const cap = Math.min(MAX_ENTRY_BYTES, MAX_TOTAL_BYTES - realTotal);
      try {
        // One byte over the cap is enough to know it is too big.
        real = inflateRawSync(data, { maxOutputLength: cap + 1 }).length;
      } catch (err) {
        if ((err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" || err instanceof RangeError) {
          throw new SpreadsheetError(tooBig());
        }
        throw new SpreadsheetError(unreadable());
      }
    } else {
      throw new SpreadsheetError(unreadable());
    }
    realTotal += real;
    if (real > MAX_ENTRY_BYTES || realTotal > MAX_TOTAL_BYTES) throw new SpreadsheetError(tooBig());
    entries.push({ name, method, crc, data, size: real });
  }
  return entries;
}

/** One file of the zip, as checkZip read it. */
interface ZipEntry {
  name: Buffer;
  /** 0 stored, 8 deflated. */
  method: number;
  crc: number;
  /** Its bytes in the zip. */
  data: Buffer;
  /** What they really unpack to. */
  size: number;
}

/**
 * A new zip with the checked entries only, the worksheets last (see
 * readXlsx). Its headers are written here: ExcelJS's streaming reader
 * goes by each entry's local header and never looks at the central directory,
 * so passing the original ones on let a file say "stored, 3 MB" in the
 * directory checkZip reads and "deflated" in the header the reader obeys,
 * and unpack without a limit (security audit 2026-12-26).
 */
function rebuildZip(entries: ZipEntry[]): Buffer {
  const isSheet = (e: ZipEntry) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name.toString("utf8"));
  const ordered = [...entries.filter((e) => !isSheet(e)), ...entries.filter(isSheet)];
  const parts: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of ordered) {
    // The fields both headers share, from "version needed" to the name length.
    const common = Buffer.alloc(24);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x0800, 2); // names in UTF-8, sizes in the header
    common.writeUInt16LE(e.method, 4);
    common.writeUInt32LE(e.crc, 10);
    common.writeUInt32LE(e.data.length, 14);
    common.writeUInt32LE(e.size, 18);
    common.writeUInt16LE(e.name.length, 22);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    common.copy(local, 4);
    parts.push(local, e.name, e.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    common.copy(central, 6);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, e.name);
    offset += local.length + e.name.length + e.data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(ordered.length, 8);
  end.writeUInt16LE(ordered.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  // The record is 22 bytes plus a comment of up to 65535.
  const stop = Math.max(0, buffer.length - 22 - 0xffff);
  for (let i = buffer.length - 22; i >= stop; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

/** One cell's value as the text a CSV export would have in that cell, cut to MAX_CELL_CHARS. */
export function cellText(v: ExcelJS.CellValue): string {
  const text = rawCellText(v);
  return text.length > MAX_CELL_CHARS ? text.slice(0, MAX_CELL_CHARS) : text;
}

function rawCellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return dateText(v);
  if (typeof v === "number") {
    // Binary floats: 25.5 stays "25.5", 25.499999999999996 becomes "25.5".
    return String(Number(v.toFixed(10)));
  }
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "object") {
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((r) => r.text).join("");
    if ("error" in v) return "";
    if ("formula" in v || "sharedFormula" in v) {
      return rawCellText((v as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    }
    if ("hyperlink" in v) {
      const text = (v as ExcelJS.CellHyperlinkValue).text as unknown;
      return typeof text === "string" ? text : rawCellText(text as ExcelJS.CellValue);
    }
  }
  return String(v);
}

function dateText(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  // Excel's floats land a few ms off the minute ("10:29:59.999").
  const t = new Date(Math.round(d.getTime() / 60_000) * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
  // A time with no date sits on Excel's day zero (1899-12-30).
  if (t.getUTCFullYear() < 1900) return time;
  const day = `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
  return time === "00:00" ? day : `${day} ${time}`;
}
