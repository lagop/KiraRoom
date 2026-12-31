import type { MoneyFormat } from "@kira/shared";
import { clientText as t } from "../translations/client-texts";
import { CONTENT_W, GREY, LIGHT, MARGIN, Pages, PURPLE, textWidth, wrapText, writePdf } from "../invoices/pdf/plain-pdf-writer";
import type { CommissionEntry, PayoutView } from "./commissions.service";

/**
 * "Ver extracto" on paper: the sheet a salon hands to a professional with her
 * month. The same figures as the screen, from the same query; written with
 * the invoice's PDF writer (production has no browser to print with).
 */
export interface CommissionStatement {
  professional: { name: string; serviceRate: number; productRate: number };
  period: { start: string; end: string };
  lines: CommissionEntry[];
  adjustments: CommissionEntry[];
  payouts: PayoutView[];
  totals: { sales: number; earned: number; adjustments: number; net: number; paid: number };
}

export interface StatementSalon {
  name: string;
  timeZone: string;
  money: Required<MoneyFormat>;
  /** "IVA", "IGIC"…: named when the base is without it. */
  taxLabel: string;
}

const RIGHT = MARGIN + CONTENT_W;
/** Lines of the table: left edge of the texts, right edge of the figures. */
const COL = {
  date: MARGIN,
  what: MARGIN + 62,
  whatWidth: 210,
  base: MARGIN + 350,
  rate: MARGIN + 392,
  amount: MARGIN + 450,
  state: RIGHT,
};

export function renderCommissionStatementPdf(statement: CommissionStatement, salon: StatementSalon): Buffer {
  // Thousands grouped, as on the screen: Spanish leaves four figures ungrouped by default.
  const moneyFormat = new Intl.NumberFormat(salon.money.locale, {
    style: "currency",
    currency: salon.money.currency,
    ...({ useGrouping: "always" } as unknown as Intl.NumberFormatOptions),
  });
  const money = (cents: number) => moneyFormat.format(cents / 100);
  const percent = (rate: number) => `${new Intl.NumberFormat(salon.money.locale, { maximumFractionDigits: 2 }).format(rate)} %`;
  const dayFormat = (timeZone: string) =>
    new Intl.DateTimeFormat(salon.money.locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone });
  const inSalon = dayFormat(salon.timeZone);
  const asWritten = dayFormat("UTC");
  const at = (d: Date | string) => inSalon.format(new Date(d));
  /** "YYYY-MM-DD", the calendar day it is. */
  const day = (d: string | null) => (d ? asWritten.format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : "—");

  const { professional } = statement;
  const title = t("commission.pdf.title", { name: professional.name });
  const period = t("commission.pdf.period", { start: day(statement.period.start), end: day(statement.period.end) });
  let tableHeader: (() => void) | null = null;

  const pages = new Pages((p) => {
    if (p.pages.length === 1) return;
    p.text(MARGIN, p.y - 10, `${title} · ${period}`, 9, "F2", GREY);
    p.y -= 22;
    tableHeader?.();
  });

  // ---- Whose, and which days ----
  const top = pages.y;
  wrapText(salon.name, CONTENT_W, 11, "F2")
    .slice(0, 1)
    .forEach((l) => pages.text(MARGIN, top - 12, l, 11, "F2", GREY));
  const titleLines = wrapText(title, CONTENT_W, 16, "F2").slice(0, 2);
  titleLines.forEach((l, i) => pages.text(MARGIN, top - 34 - i * 19, l, 16, "F2", PURPLE));
  const y = top - 34 - (titleLines.length - 1) * 19;
  pages.text(MARGIN, y - 17, period, 10);
  pages.text(
    MARGIN,
    y - 31,
    t("commission.pdf.rates", { service: percent(professional.serviceRate), product: percent(professional.productRate) }),
    9,
    "F1",
    GREY,
  );
  pages.y = y - 46;

  // ---- Totals ----
  const totals = [
    [t("commission.pdf.sales"), statement.totals.sales],
    [t("commission.pdf.earned"), statement.totals.earned],
    [t("commission.pdf.adjustments"), statement.totals.adjustments],
    [t("commission.pdf.net"), statement.totals.net],
    [t("commission.pdf.paid"), statement.totals.paid],
  ] as const;
  const gap = 6;
  const boxW = (CONTENT_W - gap * (totals.length - 1)) / totals.length;
  totals.forEach(([label, value], i) => {
    const x = MARGIN + i * (boxW + gap);
    pages.rect(x, pages.y - 50, boxW, 50, "1 1 1", LIGHT);
    wrapText(label, boxW - 12, 7.5).slice(0, 2).forEach((l, j) => pages.text(x + 6, pages.y - 13 - j * 9, l, 7.5, "F1", GREY));
    pages.text(x + 6, pages.y - 41, money(value), 11, "F2");
  });
  pages.y -= 68;

  const heading = (text: string) => {
    pages.ensure(70);
    pages.text(MARGIN, pages.y - 12, text, 11, "F2");
    pages.y -= 20;
  };
  const stateOf = (paid: boolean) => (paid ? t("commission.pdf.statePaid") : t("commission.pdf.statePending"));
  /** A row: its text wrapped under the concept, the figures on its first line. */
  const row = (date: string, what: string, width: number, figures: Array<[number, string, boolean?]>, note?: string) => {
    const texts = wrapText(what, width, 9);
    const h = 9 + (texts.length + (note ? 1 : 0)) * 11;
    pages.ensure(h);
    const base = pages.y - 12;
    pages.text(COL.date, base, date, 9);
    texts.forEach((l, i) => pages.text(COL.what, base - i * 11, l, 9));
    if (note) pages.text(COL.what, base - texts.length * 11, note, 8, "F1", GREY);
    for (const [x, text, bold] of figures) pages.right(x, base, text, 9, bold ? "F2" : "F1");
    pages.y -= h;
    pages.line(MARGIN, pages.y, RIGHT, pages.y);
  };
  const header = (columns: Array<[number, string]>, what: string) => () => {
    const hy = pages.y - 10;
    pages.text(COL.date, hy, t("commission.pdf.colDate").toUpperCase(), 7.5, "F2", PURPLE);
    pages.text(COL.what, hy, what.toUpperCase(), 7.5, "F2", PURPLE);
    for (const [x, text] of columns) pages.right(x, hy, text.toUpperCase(), 7.5, "F2", PURPLE);
    pages.line(MARGIN, hy - 5, RIGHT, hy - 5, 1, PURPLE);
    pages.y = hy - 7;
  };
  const section = (text: string, columns: Array<[number, string]>, what: string, rows: () => void) => {
    heading(text);
    tableHeader = header(columns, what);
    tableHeader();
    rows();
    tableHeader = null;
    pages.y -= 18;
  };

  const { lines, adjustments, payouts } = statement;
  if (lines.length + adjustments.length + payouts.length === 0) {
    pages.text(MARGIN, pages.y - 12, t("commission.pdf.empty"), 10, "F1", GREY);
  }
  if (lines.length > 0) {
    section(
      t("commission.pdf.lines"),
      [
        [COL.base, t("commission.pdf.colBase")],
        [COL.rate, "%"],
        [COL.amount, t("commission.pdf.colCommission")],
        [COL.state, t("commission.pdf.colState")],
      ],
      t("commission.pdf.colConcept"),
      () => {
        for (const l of lines) {
          const what = l.kind === "product" ? t("commission.pdf.product", { name: l.serviceName }) : l.serviceName;
          const net = Boolean(l.baseWithoutTax) && typeof l.base === "number";
          const base = net ? l.base! : l.amount;
          // Refunded after it was paid, with nothing left to show of its price.
          const unexplained = Boolean(l.refundedLater) && !(base > 0);
          row(
            at(l.date),
            [l.clientName, what].filter(Boolean).join(" · "),
            COL.whatWidth,
            [
              [COL.base, unexplained ? "—" : money(base)],
              [COL.rate, unexplained ? "—" : percent(l.commissionRate)],
              [COL.amount, money(l.commissionAmount), true],
              [COL.state, stateOf(l.paid)],
            ],
            l.refundedLater
              ? t("commission.pdf.refundedLater")
              : net
                ? t("commission.pdf.withoutTax", { tax: salon.taxLabel, amount: money(l.amount) })
                : undefined,
          );
        }
      },
    );
  }
  if (adjustments.length > 0) {
    section(
      t("commission.pdf.adjustments"),
      [
        [COL.amount, t("commission.pdf.colCommission")],
        [COL.state, t("commission.pdf.colState")],
      ],
      t("commission.pdf.colConcept"),
      () => {
        for (const a of adjustments) {
          row(at(a.date), a.description || t("commission.pdf.adjustment"), COL.whatWidth + 110, [
            [COL.amount, money(a.commissionAmount), true],
            [COL.state, stateOf(a.paid)],
          ]);
        }
      },
    );
  }
  if (payouts.length > 0) {
    section(
      t("commission.pdf.payouts"),
      [[COL.state, t("commission.pdf.colPaid")]],
      t("commission.pdf.colConcept"),
      () => {
        for (const p of payouts) {
          const what = p.upTo ? t("commission.pdf.payoutUpTo", { date: day(p.upTo) }) : t("commission.pdf.payout");
          row(at(p.createdAt), what, COL.whatWidth + 110, [[COL.state, money(p.amountCents), true]]);
        }
      },
    );
  }

  // The foot has the page number on the right: a long name is cut before it.
  const foot = `${title} · ${period}`;
  let shown = foot;
  while (textWidth(shown, 8) > CONTENT_W - 80) shown = `${shown.slice(0, -2)}…`;
  return writePdf(pages.pages, shown);
}

/** "comisiones_nerea-gil_2026-12-01_2026-12-31.pdf": ASCII, for the header that names the file. */
export function statementFilename(name: string, period: { start: string; end: string }): string {
  const slug = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `comisiones_${slug || "profesional"}_${period.start}_${period.end}.pdf`;
}
