/**
 * A file's rows before anything is known about them, and which of them names
 * the columns. An Excel a salon keeps by hand often opens with its title
 * ("Peluquería Goizalde — Clientas 2026") and a blank line: taking the first
 * row for the header refused every client of the file, without a word about
 * why (round 5, 2).
 */
export interface TableRow {
  /** The row's number in the file, from 1, as Excel shows it. */
  n: number;
  /** Column (from 0) -> its text, only those with any. */
  cells: Map<number, string>;
}

/** The rows read, by column name, and each one's number in the file. */
export interface Table {
  rows: Record<string, string>[];
  numbers: number[];
}

/** How many of an import's columns a row names (columns.ts, headerScore). */
export type HeaderScore = (names: string[]) => number;

/** The header is looked for in the first rows with anything in them. */
export const HEADER_SEARCH_ROWS = 20;

/** The row that names the columns: the one that names most of them, the first of a tie, else the first row. */
export function headerPosition(rows: TableRow[], score: HeaderScore): number {
  let best = 0;
  let bestScore = 0;
  rows.slice(0, HEADER_SEARCH_ROWS).forEach((row, i) => {
    const s = score([...row.cells.values()]);
    if (s > bestScore) {
      best = i;
      bestScore = s;
    }
  });
  return best;
}

/**
 * Column -> name. A column with no name is left out; a repeated one gets
 * "_1", "_2" (what papaparse does), so the first of them is the one matched.
 */
export function columnNames(header: TableRow): Map<number, string> {
  const names = new Map<number, string>();
  const used = new Map<string, number>();
  for (const [col, name] of header.cells) {
    const n = used.get(name) ?? 0;
    used.set(name, n + 1);
    names.set(col, n === 0 ? name : `${name}_${n}`);
  }
  return names;
}

/** A row by column name; null when it has nothing in any named column. */
export function namedRow(row: TableRow, names: Map<number, string>): Record<string, string> | null {
  const out: Record<string, string> = {};
  let any = false;
  for (const [col, name] of names) {
    const value = row.cells.get(col) ?? "";
    if (value) any = true;
    out[name] = value;
  }
  return any ? out : null;
}
