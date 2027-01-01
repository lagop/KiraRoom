import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { salonCurrency } from "../common/salon-currency";
import { PrismaService } from "../common/prisma/prisma.service";
import { InvoiceCalculator } from "./invoice-calculator.service";
import { FiscalService } from "./fiscal/fiscal.service";
import { AccountingService, cancelNeedsMirror } from "../accounting/accounting.service";
import { FiscalMode, InvoiceSource, InvoiceStatus, Prisma } from "@prisma/client";
import { runUnscoped } from "../common/tenancy/tenant.context";
import { ISSUE_TRANSACTION, VerifactuRecordsService } from "./fiscal/verifactu/verifactu-records.service";
import { VerifactuDispatcher } from "./fiscal/verifactu/verifactu-dispatcher.service";
import { appointmentInvoiceLines, linesForMoneyKept } from "./appointment-invoice-pricing";
import { externalInvoicingOf, pricesIncludeTaxOf } from "./salon-tax-settings";
import { addonServices } from "../appointments/visit-sync";
import { randomUUID } from "crypto";
import { TAX_REGIME_LABELS, TAX_REGIME_RATES, taxRegimeOf } from "@kira/shared";
import {
  RECTIFICATION_SERIES,
  RESERVED_SERIES,
  SIMPLIFIED_SERIES,
  dayOfIssueDate,
  formatInvoiceNumber,
  issueDateOfDay,
  salonDay,
} from "./invoice-numbering";
import { breakdownRate } from "./invoice-calculator.service";
import {
  amountCreditLines,
  rectificationLines,
  type PriorRectificationLine,
  type RectificationContext,
  type RectificationLineRequest,
} from "./rectification-lines";
import type { InvoiceLineInput } from "./invoice-calculator.service";
import { ISSUER_SELECT, IssuerIncompleteException, issuerProblem, issuerStatus, type IssuerField } from "./invoice-issuer";
import { clientText as t } from "../translations/client-texts";
import { exemptionNote } from "./fiscal/verifactu/zero-rate";

interface CreateInvoiceInput {
  tenantId: string;
  series?: string;
  issueDate?: Date;
  /** "YYYY-MM-DD": the day of the service. Kept only when it is not the issue date. */
  operationDate?: string;
  recipientType?: "client" | "tenant";
  recipientId?: string;
  recipientName: string;
  recipientTaxId?: string;
  recipientAddress?: Record<string, unknown>;
  lines: Array<{
    description: string;
    quantity: number;
    unitPriceCents: number;
    discountPct?: number;
    /** A discount on the whole line, in cents (InvoiceLineInput.discountCents). */
    discountCents?: number;
    taxRate: number;
    productId?: string;
    serviceId?: string;
    taxIncluded?: boolean;
    /** Amounts taken as they are (InvoiceLineInput.fixed): a rectification. */
    fixed?: { taxCents: number; totalCents: number };
    /** On a rectificativa: the line of the original it credits. */
    rectifiesLineId?: string;
    /** The loyalty reward's part of discountCents (InvoiceLineInput.loyaltyDiscountCents). */
    loyaltyDiscountCents?: number;
    /** A promotion code's part of discountCents and the code (InvoiceLineInput.promotionDiscountCents). */
    promotionDiscountCents?: number;
    promotionCode?: string;
    /** The invoice's rounding remainder on this line's tax (InvoiceLineInput.roundingCents). */
    roundingCents?: number;
  }>;
  /**
   * Lines that leave `taxIncluded` out follow the salon's
   * `fiscalSettings.pricesIncludeTax` (salon-tax-settings.ts) instead of
   * taking the tax on top. POST /invoices sets it; explicit true or false
   * on a line still wins.
   */
  taxIncludedFromSalon?: boolean;
  notes?: string;
  /** Rectificativas: the invoice this one corrects. */
  rectifiesInvoiceId?: string;
  /**
   * What the invoice is for (an appointment, an order). Unique per tenant:
   * a second invoice for the same source fails with P2002. Omitted: manual.
   */
  source?: { type: InvoiceSource; id: string };
}

/** An invoice just numbered and stored: what afterIssue() needs. */
export interface IssuedInvoice {
  id: string;
  fiscalMode: FiscalMode;
}

/** A line of a sale at the till, for its simplified invoice. */
export interface SimplifiedInvoiceLine {
  description: string;
  quantity: number;
  /** Unit price in cents, with the tax included or not (taxIncluded). */
  unitPriceCents: number;
  /** Percent (21, 7, 9.5). */
  taxRate: number;
  /** Left out: the salon's pricesIncludeTax (Ajustes fiscales). */
  taxIncluded?: boolean;
  /** A discount on the whole line, in cents (InvoiceLineInput.discountCents). */
  discountCents?: number;
  /** The loyalty reward's part of discountCents ("Descuento fidelidad" on the PDF). */
  loyaltyDiscountCents?: number;
  /** A promotion code's part of discountCents ("Descuento promoción CODE" on the PDF), and the code. */
  promotionDiscountCents?: number;
  promotionCode?: string;
  productId?: string;
  serviceId?: string;
}

export interface SimplifiedSaleInvoiceInput {
  tenantId: string;
  /**
   * The sale this invoice is for, and the idempotency key: one live invoice
   * per sale (sourceType pos_sale, sourceId = saleId). The till's own id for
   * the ticket or, for a sale with no row of its own, a stable id derived
   * from its payments (e.g. the first payment's id).
   */
  saleId: string;
  /** The payments the sale was charged with: named in the invoice's notes. */
  paymentIds?: string[];
  lines: SimplifiedInvoiceLine[];
  /** The salon's client, if the sale has one: named on the invoice (with her NIF if known). */
  clientId?: string;
  /** Defaults to now; the salon's calendar day of it is the issue date. */
  issueDate?: Date;
  /**
   * A full invoice (factura completa) instead: the salon's default series,
   * no 3.000 EUR cap, and the client must have a NIF (her name and NIF go on
   * it). For a sale over SIMPLIFIED_INVOICE_MAX_CENTS.
   */
  full?: boolean;
}

/** An invoice as the panel names it. */
export interface InvoiceRef {
  id: string;
  series: string;
  number: string;
}

export interface SimplifiedSaleInvoice extends IssuedInvoice {
  series: string;
  number: string;
  /** False: the sale already had its invoice, returned as it is (nothing to dispatch). */
  created: boolean;
}

/**
 * A simplified invoice (factura simplificada) may not exceed 3.000 EUR, tax
 * included, for hairdressing and beauty services (RD 1619/2012, art. 4.1).
 */
export const SIMPLIFIED_INVOICE_MAX_CENTS = 300_000;

/**
 * InvoiceSource "pos_sale" (migration 20261101190000). Spelled out rather
 * than InvoiceSource.pos_sale so this compiles against a Prisma client
 * generated before the value existed.
 */
export const POS_SALE_SOURCE = "pos_sale" as InvoiceSource;

type RectifiableInvoice = Prisma.InvoiceGetPayload<{ include: { lines: true } }>;

/**
 * How every rectificativa's note starts ("Rectificación de A000123:"). For
 * those issued before rectifiesLineId it is the only link to the original.
 */
export function rectificationNotePrefix(original: { series: string; number: string }): string {
  return `Rectificación de ${original.series}${original.number}:`;
}

@Injectable()
export class InvoiceService {
  private readonly logger = new Logger(InvoiceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly calculator: InvoiceCalculator,
    private readonly fiscal: FiscalService,
    @Optional() private readonly accounting?: AccountingService,
    @Optional() private readonly verifactu?: VerifactuRecordsService,
    @Optional() private readonly verifactuDispatcher?: VerifactuDispatcher,
  ) {}

  /**
   * Whether this salon may be on the VERI*FACTU record chain; insert() also
   * needs its chain row. It follows the activation alone: the flag only opens
   * activating and sending, and an activated salon goes on recording, with
   * its records queued, whatever happens to the flag.
   */
  private recordsVerifactu(fiscalMode: FiscalMode): boolean {
    return fiscalMode === FiscalMode.verifactu && !!this.verifactu;
  }

  async create(input: CreateInvoiceInput): Promise<{ id: string }> {
    const prepared = await this.prepare(input);
    // Number and invoice in one transaction: when the insert fails (a source
    // that already has its invoice, see fromAppointment) the number is given
    // back, so the series stays correlative with no gaps.
    const invoice = await this.prisma.$transaction((tx) => this.insert(tx, input, prepared), ISSUE_TRANSACTION);
    this.afterIssue(invoice);
    return { id: invoice.id };
  }

  /**
   * The amounts, series, date and fiscal mode of an invoice about to be
   * issued, from its lines and the salon's fiscal settings. Read with `db`:
   * the caller's transaction when the invoice is issued inside one.
   */
  private async prepare(
    input: CreateInvoiceInput,
    db: Prisma.TransactionClient = this.prisma,
    options: { rectification?: boolean } = {},
  ) {
    if (!input.lines?.length) {
      throw new BadRequestException("Invoice must have at least one line");
    }
    const tenant = await db.tenant.findUnique({
      where: { id: input.tenantId },
      select: { ...ISSUER_SELECT, fiscalMode: true, timezone: true, name: true, country: true },
    });
    if (!tenant) {
      throw new NotFoundException("Tenant not found");
    }
    // No NIF, razón social or fiscal address: refused (422) from the day in
    // INVOICE_ISSUER_BLOCK_FROM, warned about until then (invoice-issuer.ts).
    // A rectificativa corrects an invoice already issued and is never held up.
    if (!options.rectification) {
      // The salon invoices with another program: one from here would be the
      // same sale twice. A rectificativa corrects an invoice of ours, and goes on.
      if (externalInvoicingOf(tenant.fiscalSettings)) {
        throw new BadRequestException(t("invoice.error.externalInvoicing"));
      }
      const missing = issuerProblem(tenant);
      if (missing) throw new IssuerIncompleteException(missing);
    }
    const settings = (tenant.fiscalSettings as Record<string, unknown>) ?? {};
    const lines = input.taxIncludedFromSalon
      ? input.lines.map((l) =>
          l.taxIncluded === undefined || l.taxIncluded === null
            ? { ...l, taxIncluded: pricesIncludeTaxOf(settings) }
            : l,
        )
      : input.lines;
    const computation = this.calculator.compute(lines);
    const series = input.series ?? (settings.defaultSeries as string) ?? "A";
    // The salon's calendar day, stored at 00:00 UTC; its year is the
    // numbering year (invoice-numbering.ts).
    const day = dayOfIssueDate(input.issueDate ?? new Date(), tenant.timezone);
    const issueDate = issueDateOfDay(day);
    const operationDate =
      input.operationDate && input.operationDate !== day ? issueDateOfDay(input.operationDate) : null;
    // The issuer as it is now, kept on the invoice: its PDF prints these even
    // if the salon later changes its razón social or NIF.
    const issuer = {
      name: tenant.legalName || tenant.name,
      taxId: tenant.taxId ?? (typeof settings.tenantNif === "string" ? settings.tenantNif : null),
    };
    return {
      computation,
      series,
      issueDate,
      operationDate,
      year: Number(day.slice(0, 4)),
      fiscalMode: tenant.fiscalMode,
      issuer,
      currency: salonCurrency(tenant),
      exemptionNote: exemptionNote(
        settings,
        taxRegimeOf(settings),
        computation.taxBreakdown.map((row) => Number(row.rate)),
      ),
    };
  }

  /**
   * The issuer data the salon is missing (NIF, razón social, fiscal
   * address), whether invoices are refused for it yet, and the message.
   * `hasInvoices`: the salon has issued at least one invoice. During the
   * trial the home leaves the warning out until then (the checklist's «Datos
   * legales» covers it); Facturas, the invoice form and the till keep it.
   * `externalInvoicing`: the salon invoices with another program, so the
   * panel shows neither the warning nor the buttons to make an invoice.
   */
  async issuerStatus(tenantId: string) {
    const [tenant, invoice] = await Promise.all([
      this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { ...ISSUER_SELECT, timezone: true },
      }),
      this.prisma.invoice.findFirst({ where: { tenantId }, select: { id: true } }),
    ]);
    return {
      ...issuerStatus(tenant),
      hasInvoices: !!invoice,
      externalInvoicing: externalInvoicingOf(tenant?.fiscalSettings),
    };
  }

  /**
   * What refuses an invoice of this salon now (invoice-issuer.ts), or null.
   * The till asks before its sale, so the sale goes through without the
   * invoice instead of failing.
   */
  async issuerProblem(tenantId: string, db: Prisma.TransactionClient = this.prisma): Promise<IssuerField[] | null> {
    const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { ...ISSUER_SELECT, timezone: true } });
    return issuerProblem(tenant);
  }

  /** Numbers and stores the invoice, inside `tx`. */
  private async insert(
    tx: Prisma.TransactionClient,
    input: CreateInvoiceInput,
    prepared: Awaited<ReturnType<InvoiceService["prepare"]>>,
  ): Promise<IssuedInvoice & { series: string; number: string }> {
    const { computation, series, issueDate, operationDate, year, fiscalMode, issuer, currency, exemptionNote } =
      prepared;
    const withRecords = this.recordsVerifactu(fiscalMode) && (await this.verifactu!.isActivated(tx, input.tenantId));
    // The salon's chain before the number: always in this order, so two
    // invoices (or a sale with an invoice and a rectificativa) cannot wait for
    // each other, and the records follow the order of the numbers.
    if (withRecords) await this.verifactu!.lockSalon(tx, input.tenantId);
    const number = await this.allocateNumber(input.tenantId, series, year, tx);
    const invoice = await tx.invoice.create({
      data: {
        tenantId: input.tenantId,
        series,
        number,
        issueDate,
        ...(operationDate ? { operationDate } : {}),
        recipientType: input.recipientType ?? "client",
        recipientId: input.recipientId,
        recipientName: input.recipientName,
        recipientTaxId: input.recipientTaxId,
        recipientAddress: input.recipientAddress as any,
        subtotalCents: computation.subtotalCents,
        taxBreakdown: computation.taxBreakdown as any,
        totalCents: computation.totalCents,
        currency,
        status: InvoiceStatus.issued,
        fiscalMode,
        fiscalStatus:
          fiscalMode === FiscalMode.none ? "not_required" : "pending",
        sourceType: input.source?.type ?? InvoiceSource.manual,
        sourceId: input.source?.id,
        notes: input.notes,
        rectifiesInvoiceId: input.rectifiesInvoiceId,
        issuerNameAtIssue: issuer.name,
        issuerTaxIdAtIssue: issuer.taxId,
        exemptionNote,
        lines: {
          create: computation.lines.map((l) => ({
            description: l.description,
            quantity: l.quantity as any,
            unitPriceCents: l.unitPriceCents,
            discountPct: l.discountPct as any,
            taxRate: l.taxRate as any,
            taxCents: l.taxCents,
            totalCents: l.totalCents,
            productId: l.productId,
            serviceId: l.serviceId,
            taxIncluded: l.taxIncluded,
            ...(l.rectifiesLineId ? { rectifiesLineId: l.rectifiesLineId } : {}),
            ...(l.loyaltyDiscountCents ? { loyaltyDiscountCents: l.loyaltyDiscountCents } : {}),
            ...(l.promotionDiscountCents
              ? { promotionDiscountCents: l.promotionDiscountCents, promotionCode: l.promotionCode ?? null }
              : {}),
          })),
        },
      },
    });
    // VERI*FACTU: the record goes in this transaction, so an invoice that
    // cannot be recorded is not issued and its number is not used up.
    if (withRecords) await this.verifactu!.recordInvoice(tx, invoice.id);
    return { id: invoice.id, fiscalMode, series, number };
  }

  /**
   * What follows an invoice once it is committed: the fiscal dispatch and
   * the push to Holded, both in the background. An invoice issued inside a
   * caller's transaction (rectifyByAmountIn) is handed back to it to call
   * this after its commit.
   */
  afterIssue(invoice: IssuedInvoice): void {
    // Fire fiscal dispatch in the background (a no-op for VERI*FACTU: its
    // record is already written and VerifactuDispatcher sends it). Failures don't roll back the
    // invoice — the operator can retry via /invoices/:id/resend-fiscal.
    if (invoice.fiscalMode !== FiscalMode.none) {
      void this.fiscal.dispatchInvoice(invoice.id).catch((err) => {
        this.logger.warn(
          `Background fiscal dispatch failed for ${invoice.id}: ${(err as Error).message}`,
        );
      });
    }

    // Push to Holded if the salon connected it (a no-op otherwise). Started
    // after the fiscal dispatch; failures are recorded on the invoice and
    // retried by AccountingScheduler, never thrown back here.
    if (this.accounting) {
      void this.accounting.syncInvoice(invoice.id).catch((err) => {
        this.logger.warn(
          `Background accounting sync failed for ${invoice.id}: ${(err as Error).message}`,
        );
      });
    }
  }

  /**
   * The next correlative number of (tenant, series, year), formatted
   * (formatInvoiceNumber: "000123" up to 2026, "2027-000001" from 2027).
   *
   * One statement: INSERT ... ON CONFLICT DO UPDATE ... RETURNING creates the
   * counter at 1 or increments it, atomically, also when two transactions
   * create the same counter at once (the second waits for the first and then
   * increments). The upsert it replaces (create at 0, then increment) raced
   * there: the first invoices of a new series or year issued at once failed
   * with a unique violation. Called with create()'s transaction, the counter
   * row stays locked until the invoice commits, or rolls back and gives the
   * number back; the unique index on Invoice(tenantId, series, number)
   * remains the last line of defence.
   */
  async allocateNumber(
    tenantId: string,
    series: string,
    year: number,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<string> {
    const rows = await db.$queryRaw<Array<{ lastNumber: number }>>`
      INSERT INTO "fiscal_sequences" ("id", "tenantId", "series", "year", "lastNumber")
      VALUES (${randomUUID()}, ${tenantId}, ${series}, ${year}, 1)
      ON CONFLICT ("tenantId", "series", "year")
      DO UPDATE SET "lastNumber" = "fiscal_sequences"."lastNumber" + 1
      RETURNING "lastNumber"`;
    const next = Number(rows?.[0]?.lastNumber);
    if (!Number.isInteger(next) || next < 1) {
      throw new Error(`Invoice numbering failed for series ${series} ${year}`);
    }
    return formatInvoiceNumber(year, next);
  }

  async findOne(tenantId: string, id: string) {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id, tenantId },
      include: { lines: true },
    });
    if (!invoice) throw new NotFoundException("Invoice not found");
    return invoice;
  }

  /**
   * The salon's invoices, newest first, a page at a time (at most 100). `q`
   * finds a number ("A2027-000012", "000012", "12"), a client's name or a
   * NIF. Dates are whole days, both ends included.
   */
  async list(tenantId: string, filters: InvoiceListFilters) {
    const where = invoiceListWhere(tenantId, filters);
    const take = Math.min(Math.max(Math.trunc(filters.limit ?? 50), 1), 100);
    const skip =
      filters.offset !== undefined
        ? Math.max(Math.trunc(filters.offset), 0)
        : filters.page && filters.page > 1
          ? (Math.trunc(filters.page) - 1) * take
          : 0;
    return this.prisma.invoice.findMany({
      where,
      orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
      take,
      skip,
      include: { lines: true },
    });
  }

  /**
   * How many invoices the list's filters match, on all its pages, and what
   * they add up to (tax included, rectificativas subtracted). Cancelled ones
   * are counted but not added, unless they are what was asked for.
   */
  async summary(tenantId: string, filters: InvoiceListFilters) {
    const where = invoiceListWhere(tenantId, filters);
    const groups = await this.prisma.invoice.groupBy({
      by: ["status"],
      where,
      _sum: { totalCents: true },
      _count: { _all: true },
    });
    const cancelled = groups.filter((g) => g.status === InvoiceStatus.cancelled);
    const live = groups.filter((g) => g.status !== InvoiceStatus.cancelled);
    const count = (rows: typeof groups) => rows.reduce((s, g) => s + g._count._all, 0);
    const added = filters.status === InvoiceStatus.cancelled ? cancelled : live;
    return {
      count: count(groups),
      cancelledCount: count(cancelled),
      totalCents: added.reduce((s, g) => s + (g._sum.totalCents ?? 0), 0),
    };
  }

  /**
   * The live invoices that look like the one about to be made by hand: same
   * recipient (the client's record, the NIF or the name), same total, in the
   * last DUPLICATE_WINDOW_DAYS. A visit's own invoice cannot be repeated
   * (sourceId), a manual one could, with no warning. Only told: two equal
   * visits in a month are two invoices.
   */
  async similar(
    tenantId: string,
    input: { recipientId?: string; recipientName?: string; recipientTaxId?: string; totalCents: number },
  ) {
    const name = input.recipientName?.trim();
    const taxId = input.recipientTaxId?.replace(/[\s.-]/g, "");
    const same: Prisma.InvoiceWhereInput[] = [
      ...(input.recipientId ? [{ recipientId: input.recipientId }] : []),
      ...(taxId ? [{ recipientTaxId: { equals: taxId, mode: "insensitive" as const } }] : []),
      ...(name ? [{ recipientName: { equals: name, mode: "insensitive" as const } }] : []),
    ];
    if (!same.length || !(input.totalCents > 0)) return [];
    return this.prisma.invoice.findMany({
      where: {
        tenantId,
        status: { not: InvoiceStatus.cancelled },
        totalCents: input.totalCents,
        issueDate: { gte: new Date(Date.now() - DUPLICATE_WINDOW_DAYS * DAY_MS) },
        OR: same,
      },
      orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
      take: 3,
      select: { id: true, series: true, number: true, issueDate: true, totalCents: true, currency: true },
    });
  }

  /**
   * A manual invoice (POST /invoices). Refused in Spanish: a series KiraRoom
   * issues itself (R for rectificativas, T for tickets), an issue date other
   * than today's (the salon's: an invoice is dated the day it is issued, and
   * an earlier date would break the series' order), a tax rate the salon's
   * regime does not have, a line without a quantity.
   */
  async createManual(input: CreateInvoiceInput): Promise<{ id: string }> {
    const series = input.series?.trim() || undefined;
    if (series !== undefined && RESERVED_SERIES.includes(series.toUpperCase())) {
      throw new BadRequestException(t("invoice.error.seriesReserved", { series }));
    }
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: input.tenantId },
      select: { fiscalSettings: true, timezone: true },
    });
    if (!tenant) throw new NotFoundException("Tenant not found");
    if (input.issueDate) {
      const now = new Date();
      const sent = input.issueDate.toISOString().slice(0, 10);
      const today = salonDay(now, tenant.timezone);
      // A browser that works out "today" in UTC is a day behind just after
      // midnight: that is today as well.
      if (sent !== today && sent !== now.toISOString().slice(0, 10)) {
        throw new BadRequestException(t("invoice.error.issueDateToday", { today: spanishDay(today) }));
      }
    }
    // A service still to come is not invoiced as done.
    if (input.operationDate && input.operationDate > salonDay(new Date(), tenant.timezone)) {
      throw new BadRequestException(t("invoice.error.operationDateAhead"));
    }
    for (const line of input.lines ?? []) {
      if (!(Number(line.quantity) > 0)) {
        throw new BadRequestException(t("invoice.error.lineQuantity", { line: line.description }));
      }
    }
    // What the invoice points at is this salon's: a client, products and
    // services of another salon would otherwise be linked from here.
    const clientIds = [input.recipientId].filter((x): x is string => !!x);
    const productIds = [...new Set((input.lines ?? []).map((l) => l.productId).filter((x): x is string => !!x))];
    const serviceIds = [...new Set((input.lines ?? []).map((l) => l.serviceId).filter((x): x is string => !!x))];
    const own = async (rows: Promise<number>, expected: number, notOwn: string) => {
      if ((await rows) !== expected) throw new BadRequestException(notOwn);
    };
    if (clientIds.length) {
      await own(this.prisma.client.count({ where: { id: { in: clientIds }, tenantId: input.tenantId } }), clientIds.length, t("invoice.error.clientNotOfSalon"));
    }
    if (productIds.length) {
      await own(this.prisma.product.count({ where: { id: { in: productIds }, tenantId: input.tenantId } }), productIds.length, t("invoice.error.productNotOfSalon"));
    }
    if (serviceIds.length) {
      await own(this.prisma.service.count({ where: { id: { in: serviceIds }, tenantId: input.tenantId } }), serviceIds.length, t("invoice.error.serviceNotOfSalon"));
    }
    assertRegimeRates(tenant.fiscalSettings, input.lines ?? []);
    // Always today, the salon's.
    return this.create({ ...input, series, issueDate: undefined });
  }

  /**
   * The simplified invoice (factura simplificada, series T) of a sale at the
   * till, issued inside the caller's transaction `tx` (the sale's own), so
   * the sale and its invoice commit or roll back together. Numbered like any
   * invoice (its own correlative series T per year).
   *
   * Idempotent by the sale: sourceType pos_sale, sourceId = saleId. A second
   * call for the same sale (a retry, or two at once: they wait for each
   * other here) returns the invoice already issued, `created: false`. A
   * cancelled one does not count: the sale can be invoiced again.
   *
   * Refused (400): no lines, a total over 3.000 EUR
   * (SIMPLIFIED_INVOICE_MAX_CENTS: that needs a full invoice), a client that
   * is not this salon's. When `created`, the caller calls afterIssue() once
   * its transaction commits (fiscal dispatch, Holded).
   */
  async issueSimplifiedInvoiceForSale(
    tx: Prisma.TransactionClient,
    input: SimplifiedSaleInvoiceInput,
  ): Promise<SimplifiedSaleInvoice> {
    const { tenantId, saleId } = input;
    if (!saleId) throw new BadRequestException(t("invoice.error.saleMissing"));
    const lockKey = `invoice:pos_sale:${tenantId}:${saleId}`;
    await tx.$queryRaw`SELECT 1 AS ok FROM (SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))) AS l`;
    const existing = await tx.invoice.findFirst({
      where: {
        tenantId,
        sourceType: POS_SALE_SOURCE,
        sourceId: saleId,
        status: { not: InvoiceStatus.cancelled },
      },
      select: { id: true, fiscalMode: true, series: true, number: true },
    });
    if (existing) return { ...existing, created: false };
    if (input.full && !input.clientId) {
      throw new BadRequestException(t("invoice.error.fullNeedsClient"));
    }

    let recipient: Pick<
      CreateInvoiceInput,
      "recipientType" | "recipientId" | "recipientName" | "recipientTaxId" | "recipientAddress"
    > = {
      recipientType: "tenant",
      recipientName: "Consumidor final",
    };
    if (input.clientId) {
      const client = await tx.client.findFirst({
        where: { id: input.clientId, tenantId },
        select: { id: true, firstName: true, lastName: true, taxId: true },
      });
      if (!client) throw new BadRequestException(t("invoice.error.saleClientNotOfSalon"));
      if (input.full && !client.taxId?.trim()) {
        throw new BadRequestException(t("invoice.error.fullNeedsTaxId"));
      }
      recipient = {
        recipientType: "client",
        recipientId: client.id,
        recipientName: `${client.firstName} ${client.lastName}`.trim(),
        recipientTaxId: client.taxId ?? undefined,
      };
    }
    const paymentIds = (input.paymentIds ?? []).filter(Boolean);
    const invoiceInput: CreateInvoiceInput = {
      tenantId,
      // A full invoice: the salon's own series (prepare() reads its defaultSeries).
      series: input.full ? undefined : SIMPLIFIED_SERIES,
      issueDate: input.issueDate,
      ...recipient,
      lines: input.lines,
      taxIncludedFromSalon: true,
      notes: input.full
        ? `Factura de la venta ${saleId}${paymentIds.length ? ` (pagos: ${paymentIds.join(", ")})` : ""}`
        : paymentIds.length
        ? `Factura simplificada de la venta ${saleId} (pagos: ${paymentIds.join(", ")})`
        : `Factura simplificada de la venta ${saleId}`,
      source: { type: POS_SALE_SOURCE, id: saleId },
    };
    const prepared = await this.prepare(invoiceInput, tx);
    if (!input.full && prepared.computation.totalCents > SIMPLIFIED_INVOICE_MAX_CENTS) {
      throw new BadRequestException(t("invoice.error.simplifiedMax"));
    }
    const issued = await this.insert(tx, invoiceInput, prepared);
    return { ...issued, created: true };
  }

  /**
   * Cancels an invoice (status cancelled), with a reason. Refused while it
   * has rectificativas that are not cancelled: the tax reports would then
   * count only the negative rectificativa. An appointment whose invoice is
   * cancelled can be invoiced again (the source's unique index only covers
   * live invoices).
   */
  async cancel(tenantId: string, id: string, reason: string) {
    const why = requireReason(reason);
    const updated = await this.prisma.$transaction(async (tx) => {
      // The lock a rectificativa takes on its original (rectifyIn): none is
      // issued while this decides.
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`;
      const invoice = await tx.invoice.findFirst({ where: { id, tenantId }, include: { lines: true } });
      if (!invoice) throw new NotFoundException("Invoice not found");
      if (invoice.status === InvoiceStatus.cancelled) {
        throw new BadRequestException(t("invoice.error.alreadyCancelled"));
      }
      await this.assertNoLiveRectifications(tx, invoice);
      // Recorded in VERI*FACTU: cancelling it means annulling it at the AEAT
      // too, in this same transaction. False for any other invoice.
      const annulled = (await this.verifactu?.recordAnulacion(tx, id)) ?? false;
      return tx.invoice.update({
        where: { id },
        data: {
          status: InvoiceStatus.cancelled,
          ...(annulled ? { fiscalStatus: "pending" as const } : {}),
          notes: [invoice.notes, `CANCELLED: ${why}`].filter(Boolean).join("\n"),
          ...this.holdedCancelMark(invoice),
        },
      });
    }, ISSUE_TRANSACTION);
    this.mirrorCancellation(id);
    return updated;
  }

  /** 400 when `invoice` has rectificativas that are not cancelled. */
  private async assertNoLiveRectifications(db: Prisma.TransactionClient, invoice: RectifiableInvoice): Promise<void> {
    const live = await db.invoice.findMany({
      where: this.rectificationsOf(invoice),
      select: { series: true, number: true },
    });
    if (live.length > 0) {
      const names = live.map((r) => `${r.series}${r.number}`).join(", ");
      throw new BadRequestException(
        t("invoice.error.hasRectifications", { invoice: `${invoice.series}${invoice.number}`, names }),
      );
    }
  }

  /**
   * An invoice already sent to Holded stayed there as a live sale after it
   * was cancelled here. Marked in the same update that cancels it, so the
   * mirroring cannot be lost; AccountingService does it (and retries it).
   */
  private holdedCancelMark(invoice: { accountingExternalId: string | null; accountingStatus: string }) {
    return cancelNeedsMirror(invoice) ? { accountingCancelStatus: "pending" as const } : {};
  }

  private mirrorCancellation(id: string): void {
    if (!this.accounting) return;
    void this.accounting.reflectCancellation(id).catch((err) => {
      this.logger.warn(`Background Holded cancellation failed for ${id}: ${(err as Error).message}`);
    });
  }

  /**
   * Anular: marks the invoice cancelled AND, if fiscalMode!=none,
   * emits the AEAT/TBAI `<RegistroAnulacion>` envelope via FiscalService.
   */
  async anulate(tenantId: string, id: string, reason: string) {
    reason = requireReason(reason);
    const invoice = await this.findOne(tenantId, id);
    if (invoice.status === InvoiceStatus.cancelled) {
      throw new BadRequestException(t("invoice.error.alreadyCancelled"));
    }
    // As cancel(): not while it has live rectificativas.
    await this.assertNoLiveRectifications(this.prisma, invoice);

    let fiscalAnulated = false;
    const recorded = this.verifactu && (await this.prisma.verifactuRecord.count({ where: { invoiceId: id, tenantId } })) > 0;
    if (recorded) {
      // The anulación record and the cancellation, together; Holded is told
      // afterwards, like any other cancellation. Under the lock a rectificativa
      // takes on its original (rectifyIn), so none slips in while this decides.
      const anulated = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`;
        await this.assertNoLiveRectifications(tx, invoice);
        await this.verifactu!.recordAnulacion(tx, id);
        const updated = await tx.invoice.update({
          where: { id },
          data: {
            status: InvoiceStatus.cancelled,
            fiscalStatus: "pending",
            notes: [invoice.notes, `ANULADA: ${reason}`].filter(Boolean).join("\n"),
            ...this.holdedCancelMark(invoice),
          },
        });
        return { ...updated, fiscalAnulated: true };
      }, ISSUE_TRANSACTION);
      this.mirrorCancellation(id);
      return anulated;
    }
    if (this.fiscal) {
      try {
        fiscalAnulated = await this.fiscal.anulateInvoice(id, reason);
      } catch (err) {
        this.logger.warn(
          `Fiscal anulation failed for ${id}: ${(err as Error).message}`,
        );
      }
    }

    const updated = await this.prisma.invoice.update({
      where: { id },
      data: {
        status: InvoiceStatus.cancelled,
        notes: [
          invoice.notes,
          `ANULATED: ${reason}${fiscalAnulated ? " [fiscal OK]" : " [fiscal pending]"}`,
        ]
          .filter(Boolean)
          .join("\n"),
        ...this.holdedCancelMark(invoice),
      },
    });
    this.mirrorCancellation(id);
    return { ...updated, fiscalAnulated };
  }

  /**
   * Rectify: creates a NEW invoice with series="R" referencing the
   * original, marked with the negative amount delta. Used for partial
   * refunds, discounts, etc. No lines: what is left of the whole original
   * (for one never rectified, each line's stored amounts negated, so the
   * two net to zero). Lines that name an original line credit it from what
   * is left of it; past what is left is refused (rectification-lines.ts).
   * Free lines without taxIncluded follow the salon's pricesIncludeTax.
   */
  async emitRectification(
    tenantId: string,
    originalInvoiceId: string,
    lines: RectificationLineRequest[] | undefined,
    reason: string,
  ): Promise<{ id: string }> {
    const issued = await this.prisma.$transaction((tx) =>
      this.rectifyIn(tx, tenantId, originalInvoiceId, reason, (original, context) =>
        rectificationLines(original.lines, lines, context),
      ),
      ISSUE_TRANSACTION,
    );
    this.afterIssue(issued);
    return { id: issued.id };
  }

  /**
   * A rectificativa by difference for `amountCents` of the invoice's price
   * (a discount given at the till after the invoice was issued), issued
   * inside the caller's transaction like any other rectificativa: series
   * R, numbered, linked line by line to the original and counted in what is
   * left to credit of it. The caller calls afterIssue() once it commits.
   */
  rectifyByAmountIn(
    tx: Prisma.TransactionClient,
    tenantId: string,
    originalInvoiceId: string,
    amountCents: number,
    reason: string,
    /** The money the credit stands for: the rectificativa credits it exactly (amountCreditLines). */
    moneyCents?: number,
  ): Promise<IssuedInvoice> {
    return this.rectifyIn(tx, tenantId, originalInvoiceId, reason, (original, context) =>
      amountCreditLines(original.lines, amountCents, context, moneyCents),
    );
  }

  /**
   * Throws what rectifyByAmountIn would refuse (a cancelled invoice, more
   * than is left to credit), without issuing anything or locking: a check
   * before a sale is written. rectifyByAmountIn checks again under the lock.
   */
  async assertCreditable(tenantId: string, originalInvoiceId: string, amountCents: number): Promise<number> {
    const original = await this.rectifiable(this.prisma, tenantId, originalInvoiceId);
    const lines = amountCreditLines(original.lines, amountCents, await this.creditContext(this.prisma, original));
    // What the rectificativa would credit, in money (tax included): its lines' totals are negative.
    return -lines.reduce((sum, l) => sum + (l.fixed?.totalCents ?? this.calculator.compute([l]).totalCents), 0);
  }

  private async rectifyIn(
    tx: Prisma.TransactionClient,
    tenantId: string,
    originalInvoiceId: string,
    reason: string,
    linesOf: (original: RectifiableInvoice, context: RectificationContext) => InvoiceLineInput[],
  ): Promise<IssuedInvoice> {
    // One rectificativa of an invoice at a time: a second one waits here
    // until the first commits, and then sees what it credited.
    await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${originalInvoiceId} AND "tenantId" = ${tenantId} FOR UPDATE`;
    const original = await this.rectifiable(tx, tenantId, originalInvoiceId);
    const input: CreateInvoiceInput = {
      tenantId,
      series: RECTIFICATION_SERIES,
      recipientType: "client",
      recipientId: original.recipientId ?? undefined,
      recipientName: original.recipientName,
      recipientTaxId: original.recipientTaxId ?? undefined,
      lines: linesOf(original, {
        ...(await this.creditContext(tx, original)),
        // A free line that does not say whether its price includes the tax
        // is read the way the salon prices (Ajustes fiscales), like a manual
        // invoice line (POST /invoices).
        freeLinesTaxIncluded: await this.salonPricesIncludeTax(tx, tenantId),
      }),
      notes: `${rectificationNotePrefix(original)} ${reason}`,
      rectifiesInvoiceId: original.id,
    };
    const { id, fiscalMode } = await this.insert(tx, input, await this.prepare(input, tx, { rectification: true }));
    return { id, fiscalMode };
  }

  private async salonPricesIncludeTax(db: Prisma.TransactionClient, tenantId: string): Promise<boolean> {
    const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { fiscalSettings: true } });
    return pricesIncludeTaxOf(tenant?.fiscalSettings);
  }

  /** The invoice to rectify, with its lines: 404 if not this salon's, 400 if cancelled. */
  private async rectifiable(
    db: Prisma.TransactionClient,
    tenantId: string,
    id: string,
  ): Promise<RectifiableInvoice> {
    const invoice = await db.invoice.findFirst({ where: { id, tenantId }, include: { lines: true } });
    if (!invoice) throw new NotFoundException("Invoice not found");
    if (invoice.status === InvoiceStatus.cancelled) {
      throw new BadRequestException(
        t("invoice.error.cancelledNoRectify", { invoice: `${invoice.series}${invoice.number}` }),
      );
    }
    return invoice;
  }

  /**
   * What earlier rectificativas of `original` credited: the lines of every
   * non-cancelled one. Found by the line link (rectifiesLineId) and by the
   * note every rectificativa carries ("Rectificación de A000123: ..."), which
   * is the only link the ones issued before the line link have. Their lines
   * have no rectifiesLineId and count against the invoice as a whole
   * (rectification-lines.ts).
   */
  private async creditContext(db: Prisma.TransactionClient, original: RectifiableInvoice) {
    const earlier = await db.invoice.findMany({
      where: this.rectificationsOf(original),
      select: { lines: { select: { rectifiesLineId: true, quantity: true, taxCents: true, totalCents: true } } },
    });
    return {
      prior: earlier.flatMap((inv) => inv.lines) as PriorRectificationLine[],
      invoiceTotalCents: original.totalCents,
    };
  }

  async resendFiscal(tenantId: string, id: string) {
    const invoice = await this.findOne(tenantId, id);
    if (invoice.fiscalStatus === "not_required") {
      throw new BadRequestException("Invoice has no fiscal mode configured");
    }
    const last = await this.prisma.verifactuRecord.findFirst({ where: { invoiceId: id }, orderBy: { sequence: "desc" } });
    if (last && this.verifactu) {
      // A new record; the one with errors stays as it was. An anulación
      // has no correction: rejected, it is generated again; accepted with
      // errors, it annulled the invoice.
      if (last.kind === "anulacion") {
        if (last.status === "rejected") await this.verifactu.recordAnulacionAgain(tenantId, id);
      } else if (last.status === "rejected" || last.status === "accepted_with_errors") {
        await this.verifactu.recordSubsanacion(tenantId, id);
      }
      // Waiting records go with the next submission; after a failure, try now.
      await this.prisma.verifactuChain.updateMany({
        where: { tenantId, failedAttempts: { gt: 0 } },
        data: { nextSendAt: new Date() },
      });
      this.kickDispatcher();
      return this.findOne(tenantId, id);
    }
    await this.prisma.invoice.update({
      where: { id },
      data: {
        fiscalStatus: "pending",
        fiscalError: null,
      },
    });
    await this.fiscal.dispatchInvoice(id);
    return this.findOne(tenantId, id);
  }

  /**
   * Sends what is due now instead of at the next interval, in the background.
   * The dispatcher works across salons, so not inside this request's tenant:
   * there it would only see this salon, and leave the others to wait.
   */
  private kickDispatcher(): void {
    const dispatcher = this.verifactuDispatcher;
    if (!dispatcher) return;
    void runUnscoped(() => dispatcher.tick()).catch((err) => {
      this.logger.warn(`VERI*FACTU submission after a resend failed: ${(err as Error).message}`);
    });
  }

  /** The live (not cancelled) rectificativas of `original`, by note or line link (see creditContext). */
  private rectificationsOf(original: RectifiableInvoice): Prisma.InvoiceWhereInput {
    const lineIds = original.lines.map((l) => l.id);
    return {
      tenantId: original.tenantId,
      id: { not: original.id },
      status: { not: InvoiceStatus.cancelled },
      OR: [
        { notes: { startsWith: rectificationNotePrefix(original) } },
        ...(lineIds.length ? [{ lines: { some: { rectifiesLineId: { in: lineIds } } } }] : []),
      ],
    };
  }

  /**
   * Convert a completed appointment into an invoice. On completion
   * (AppointmentService) only for salons that opted in
   * (`fiscalSettings.autoInvoiceAppointments`); asked for explicitly
   * (POST /invoices/from-appointment/:id, `requested`) whatever that setting,
   * and only for an appointment of `tenantId`.
   *
   * Idempotent: an appointment has at most one live invoice. The invoice
   * carries sourceType "appointment" + sourceId, unique per tenant among
   * invoices that are not cancelled, so completing twice, or two completions
   * at once, return the invoice already issued instead of a second one (an
   * issued invoice cannot simply be withdrawn: with VERI*FACTU it is already
   * chained and sent). Once its invoice is cancelled, the appointment can be
   * invoiced again.
   */
  async fromAppointment(
    appointmentId: string,
    options: { tenantId?: string; requested?: boolean } = {},
  ): Promise<{ id: string } | null> {
    const appt = await this.prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: {
        client: true,
        service: true,
        tenant: { select: { fiscalSettings: true } },
        // Every service of the visit, for one line each.
        services: { include: { service: true }, orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }] },
      },
    });
    if (!appt || (options.tenantId !== undefined && appt.tenantId !== options.tenantId)) {
      if (options.requested) throw new NotFoundException(t("invoice.error.appointmentNotFound"));
      return null;
    }

    const existing =
      (await this.appointmentInvoice(appt.tenantId, appt.id)) ??
      // Charged at the till with its ticket or invoice: that is the visit's,
      // and another would declare the same money twice.
      (options.requested ? await this.saleInvoiceOf(appt.tenantId, appt.id) : null);
    if (existing) return { id: existing.id };

    if (appt.status !== "completed") {
      if (options.requested) {
        throw new BadRequestException(t("invoice.error.appointmentNotCompleted"));
      }
      return null;
    }
    const settings =
      (appt.tenant.fiscalSettings as Record<string, unknown>) ?? {};
    // «Facturo con otro sistema» wins over the automatic invoice; asked for by
    // hand, prepare() refuses it and says why.
    if (!options.requested && (!settings.autoInvoiceAppointments || externalInvoicingOf(settings))) return null;
    // The automatic invoice is skipped, not failed, while the salon has no
    // issuer data and invoices are refused for it. Asked for by hand, the
    // 422 from prepare() says what is missing.
    if (!options.requested) {
      const missing = await this.issuerProblem(appt.tenantId);
      if (missing) {
        this.logger.warn(
          `Appointment ${appt.id}: automatic invoice skipped, the salon ${appt.tenantId} is missing its issuer data (${missing.join(", ")})`,
        );
        return null;
      }
    }

    let lines = appointmentInvoiceLines(
      { ...appt, addons: await addonServices(this.prisma, appt.tenantId, (appt as any).addons) },
      settings,
    );
    // Part of it given back already: the invoice is for what the salon kept.
    const kept = await this.moneyKept(appt, this.calculator.compute(lines).totalCents);
    if (kept === 0) {
      if (options.requested) throw new BadRequestException(t("invoice.error.appointmentRefunded"));
      return null;
    }
    if (kept !== null) lines = linesForMoneyKept(lines, kept);

    try {
      return await this.create({
        tenantId: appt.tenantId,
        recipientType: appt.client ? "client" : "tenant",
        recipientId: appt.client?.id,
        recipientName: appt.client
          ? `${appt.client.firstName} ${appt.client.lastName}`
          : "Consumidor final",
        // The client's NIF, as a manual invoice for her would carry it.
        recipientTaxId: appt.client?.taxId ?? undefined,
        lines,
        notes: `Generada desde cita ${appt.id}`,
        operationDate: appt.scheduledDate?.toISOString?.().slice(0, 10),
        source: { type: InvoiceSource.appointment, id: appt.id },
      });
    } catch (err) {
      // Lost the race to a concurrent call: its invoice is the one. Our
      // transaction rolled back, number included.
      if (isUniqueViolation(err)) {
        const winner = await this.appointmentInvoice(appt.tenantId, appt.id);
        if (winner) return { id: winner.id };
      }
      throw err;
    }
  }

  /**
   * What the salon kept of a visit charged and refunded since, in cents of
   * money; null when nothing was given back, or when the visit is not charged
   * yet (a refunded deposit says nothing about its price). A discount at the
   * till charges less than its lines: being "paid" is what tells.
   */
  private async moneyKept(
    appt: { id: string; tenantId: string; paymentStatus?: string | null },
    totalCents: number,
  ): Promise<number | null> {
    const payments = await this.prisma.payment.findMany({
      where: {
        tenantId: appt.tenantId,
        appointmentId: appt.id,
        status: { in: ["paid", "refunded"] },
        method: { not: "loyalty_points" },
      },
      select: { amount: true, status: true, refunds: { where: { status: "succeeded" }, select: { amount: true } } },
    });
    let charged = 0;
    let refunded = 0;
    for (const p of payments) {
      charged += p.amount;
      // Refunded before refunds were recorded one by one: all of it.
      refunded += p.refunds.length > 0 ? p.refunds.reduce((s, r) => s + r.amount, 0) : p.status === "refunded" ? p.amount : 0;
    }
    if (refunded <= 0 || (appt.paymentStatus !== "paid" && charged < totalCents)) return null;
    return Math.min(totalCents, Math.max(0, charged - refunded));
  }

  /** The live invoice a visit already has: its own, or the one of the till sale it was charged in. */
  async ofAppointment(tenantId: string, appointmentId: string): Promise<InvoiceRef | null> {
    return (
      (await this.appointmentInvoice(tenantId, appointmentId)) ?? (await this.saleInvoiceOf(tenantId, appointmentId))
    );
  }

  private async saleInvoiceOf(tenantId: string, appointmentId: string): Promise<InvoiceRef | null> {
    const lines = await this.prisma.posSaleLine.findMany({
      where: { tenantId, appointmentId },
      select: { saleId: true },
    });
    if (lines.length === 0) return null;
    return this.prisma.invoice.findFirst({
      where: {
        tenantId,
        sourceType: POS_SALE_SOURCE,
        sourceId: { in: [...new Set(lines.map((l) => l.saleId))] },
        status: { not: InvoiceStatus.cancelled },
      },
      select: { id: true, series: true, number: true },
    });
  }

  /** The live (not cancelled) invoice of an appointment, if any. */
  private appointmentInvoice(tenantId: string, appointmentId: string): Promise<InvoiceRef | null> {
    return this.prisma.invoice.findFirst({
      where: {
        tenantId,
        sourceType: InvoiceSource.appointment,
        sourceId: appointmentId,
        status: { not: InvoiceStatus.cancelled },
      },
      select: { id: true, series: true, number: true },
    });
  }
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** How far back similar() looks for an invoice like the one being made. */
const DUPLICATE_WINDOW_DAYS = 30;

export interface InvoiceListFilters {
  series?: string;
  status?: string;
  q?: string;
  dateFrom?: string;
  dateTo?: string;
  /** Older names of dateFrom / dateTo, still accepted. */
  fromDate?: string;
  toDate?: string;
  limit?: number;
  offset?: number;
  page?: number;
}

/** What the list and its total share: series, status, days and search. */
function invoiceListWhere(tenantId: string, filters: InvoiceListFilters): Prisma.InvoiceWhereInput {
  const where: Prisma.InvoiceWhereInput = { tenantId };
  if (filters.series) where.series = filters.series;
  if (filters.status) where.status = filters.status as InvoiceStatus;
  const from = filters.dateFrom ?? filters.fromDate;
  const to = filters.dateTo ?? filters.toDate;
  if (from || to) {
    // An issue date is the salon's day at 00:00 UTC (older ones, an
    // instant during it): the last day counts whole.
    where.issueDate = {
      ...(from ? { gte: issueDateOfDay(from) } : {}),
      ...(to ? { lt: new Date(issueDateOfDay(to).getTime() + DAY_MS) } : {}),
    };
  }
  const q = filters.q?.trim();
  if (q) where.OR = invoiceSearch(q);
  return where;
}

/** A cancellation's reason, trimmed: 400 when there is none. */
function requireReason(reason: string | undefined | null): string {
  const why = typeof reason === "string" ? reason.trim() : "";
  if (!why) throw new BadRequestException(t("invoice.form.cancelReason"));
  return why;
}

/** "2026-11-01" as "01/11/2026". */
function spanishDay(day: string): string {
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * 400 when a line's tax rate is not one of the salon's regime
 * (TAX_REGIME_RATES: IVA 0/4/10/21, IGIC 0/3/7/9,5/15/20, IPSI ...).
 */
export function assertRegimeRates(fiscalSettings: unknown, lines: Array<{ taxRate: number }>): void {
  const regime = taxRegimeOf(fiscalSettings);
  const allowed = TAX_REGIME_RATES[regime];
  for (const line of lines) {
    const rate = breakdownRate(Number(line.taxRate));
    if (!allowed.includes(rate)) {
      const list = allowed.map((r) => String(r).replace(".", ",")).join(", ");
      throw new BadRequestException(
        t("invoice.error.rateNotInRegime", {
          tax: TAX_REGIME_LABELS[regime],
          rate: String(line.taxRate).replace(".", ","),
          list,
        }),
      );
    }
  }
}

/**
 * What `q` matches in the invoice list: the number ("A2027-000012" splits
 * into series A and number 2027-000012; "000012", "12" match a part of the
 * number), the recipient's name or NIF.
 */
function invoiceSearch(q: string): Prisma.InvoiceWhereInput[] {
  const or: Prisma.InvoiceWhereInput[] = [
    { number: { contains: q } },
    { recipientName: { contains: q, mode: "insensitive" } },
    { recipientTaxId: { contains: q.replace(/[\s.-]/g, ""), mode: "insensitive" } },
  ];
  const full = /^([A-Za-z]+)[\s-]?(\d[\d-]*)$/.exec(q);
  if (full) or.push({ series: { equals: full[1], mode: "insensitive" }, number: { contains: full[2] } });
  return or;
}
