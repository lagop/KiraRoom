import { AppointmentStatus, PaymentStatus } from "@prisma/client";
import { salonToday } from "../analytics/analytics-metrics";
import { commissionCents, shareCommission } from "./appointment-commission";
import { COMMISSION_SHARE_SELECT, commissionShareOf, ensureCommissionParts } from "./commission-shares";
import { lockProfessionalCommissions } from "./commission-lock";
import { effectiveCommissionRate, numberOrNull } from "./commission-rate";
import { CommissionTerms, catalogueCommissionBase, commissionTermsOf } from "./commission-terms";

/**
 * What a new commission percentage does to the work already there.
 *
 * A visit takes its rate when it is completed and paid
 * (appointment-commission.ts). One done last week and charged today took the
 * rate of today, so raising a professional from 10 to 20 % also raised work
 * done at 10. The rate now counts from the day it is changed:
 *
 *   - by default, the visits before today (the salon's day) that have no rate
 *     yet keep the one that applied until now, written on them. Today's and
 *     later ones take the new one; what already has a rate is not touched;
 *   - with `includePending` ("aplicar también a lo pendiente", to correct a
 *     mistake), nothing is kept: everything not paid out that earned the old
 *     rate earns the new one, visits and till lines. A visit or line with a
 *     rate of its own, different from the old one, keeps it. What was paid
 *     out is never rewritten.
 */

type Db = any;

/** The rates in force before and after; services and products apart. */
export interface RateChange {
  professionalId: string;
  service?: { from: number; to: number };
  product?: { from: number; to: number };
}

export interface RateChangeResult {
  /** Visits that keep the old rate. */
  kept: number;
  /** Visits and till lines moved to the new one. */
  updated: number;
}

const NOT_DONE: AppointmentStatus[] = [AppointmentStatus.cancelled, AppointmentStatus.no_show];
const changed = (r?: { from: number; to: number }): r is { from: number; to: number } => !!r && r.from !== r.to;

/** The changes of one professional's own rates (undefined: not sent). */
export function professionalRateChange(
  before: { id: string; commissionRate: unknown; productCommissionRate: unknown },
  update: { commissionRate?: unknown; productCommissionRate?: unknown },
  terms: CommissionTerms,
): RateChange | null {
  const change: RateChange = { professionalId: before.id };
  if (update.commissionRate !== undefined) {
    change.service = {
      from: effectiveCommissionRate(before.commissionRate, terms.defaultRate),
      to: effectiveCommissionRate(update.commissionRate, terms.defaultRate),
    };
  }
  if (update.productCommissionRate !== undefined) {
    change.product = {
      from: effectiveCommissionRate(before.productCommissionRate, terms.productDefaultRate),
      to: effectiveCommissionRate(update.productCommissionRate, terms.productDefaultRate),
    };
  }
  return changed(change.service) || changed(change.product) ? change : null;
}

/** The changes a new "Comisión por defecto" makes to whoever has no rate of their own. */
export async function defaultRateChanges(
  db: Db,
  tenantId: string,
  before: { defaultRate: number; productDefaultRate: number },
  update: { defaultRate?: number; productDefaultRate?: number },
): Promise<RateChange[]> {
  const service = update.defaultRate === undefined ? undefined : { from: before.defaultRate, to: update.defaultRate };
  const product =
    update.productDefaultRate === undefined
      ? undefined
      : { from: before.productDefaultRate, to: update.productDefaultRate };
  if (!changed(service) && !changed(product)) return [];
  const team: Array<{ id: string; commissionRate: unknown; productCommissionRate: unknown }> =
    await db.professional.findMany({
      where: { tenantId },
      select: { id: true, commissionRate: true, productCommissionRate: true },
    });
  return team
    .map((p) => ({
      professionalId: p.id,
      ...(changed(service) && numberOrNull(p.commissionRate) === null ? { service } : {}),
      ...(changed(product) && numberOrNull(p.productCommissionRate) === null ? { product } : {}),
    }))
    .filter((c: RateChange) => c.service || c.product);
}

/**
 * Applies the changes to the work already there. Inside the transaction that
 * writes the new rate, under each professional's commission lock: a "Pagar"
 * at the same moment sees all of it or none.
 */
export async function applyRateChanges(
  tx: Db,
  tenantId: string,
  changes: RateChange[],
  opts: { includePending?: boolean; doneOnly?: boolean; now?: Date } = {},
): Promise<RateChangeResult> {
  const result: RateChangeResult = { kept: 0, updated: 0 };
  if (changes.length === 0) return result;
  await lockProfessionalCommissions(tx, tenantId, changes.map((c) => c.professionalId));

  if (!opts.includePending) {
    const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { timezone: true } });
    const today = new Date(`${salonToday(tenant.timezone, opts.now)}T00:00:00.000Z`);
    for (const c of changes) {
      if (!changed(c.service)) continue;
      const { count } = await tx.appointment.updateMany({
        where: {
          tenantId,
          professionalId: c.professionalId,
          scheduledDate: { lt: today },
          status: { notIn: NOT_DONE },
          commissionRate: null,
          commissionPaid: false,
          isTest: false,
        },
        data: { commissionRate: c.service.from },
      });
      result.kept += count + (await keepPartRates(tx, tenantId, c.professionalId, c.service.from, today));
    }
    return result;
  }

  const terms = await commissionTermsOf(tx, tenantId);
  for (const c of changes) {
    if (changed(c.service)) {
      const visits: any[] = await tx.appointment.findMany({
        where: {
          tenantId,
          professionalId: c.professionalId,
          commissionPaid: false,
          commissionRate: c.service.from,
          isTest: false,
          ...(opts.doneOnly ? { status: AppointmentStatus.completed } : {}),
        },
        select: {
          id: true,
          professionalId: true,
          status: true,
          paymentStatus: true,
          totalAmount: true,
          commissionAmount: true,
          ...COMMISSION_SHARE_SELECT,
        },
      });
      for (const v of visits) {
        // Done and charged (also if refunded since: its figure is what the
        // refund is taken from): its new figure. Otherwise it has none yet,
        // and takes the rate when it is charged, like any other.
        const settled =
          numberOrNull(v.commissionAmount) !== null ||
          (v.status === AppointmentStatus.completed && v.paymentStatus === PaymentStatus.paid);
        const share = commissionShareOf(v, v.professionalId)!;
        const amount = shareCommission({ ...v, commissionRate: c.service.to }, share, null, terms).amount;
        const { count } = await tx.appointment.updateMany({
          where: { id: v.id, tenantId, commissionPaid: false },
          data: settled
            ? { commissionRate: c.service.to, commissionAmount: amount }
            : { commissionRate: null, commissionAmount: null },
        });
        result.updated += count;
      }
      result.updated += await moveParts(tx, tenantId, c.professionalId, c.service, terms, opts.doneOnly === true);
      result.updated += await moveLines(tx, tenantId, c.professionalId, "service", c.service);
    }
    if (changed(c.product)) {
      result.updated += await moveLines(tx, tenantId, c.professionalId, "product", c.product);
    }
  }
  return result;
}

/** What a professional has done and not been paid for, at a rate other than today's. */
export interface OtherRates {
  /** The rate in force. */
  rate: number;
  others: Array<{ rate: number; count: number }>;
}

/**
 * The pending commissions left at another percentage: "Aplicar también a lo
 * pendiente" not ticked when the rate was changed. It was offered only at
 * that moment, so a box missed could never be ticked again (round 5, 11).
 */
export async function pendingAtOtherRates(
  db: Db,
  tenantId: string,
  professional: { id: string; commissionRate: unknown; productCommissionRate: unknown },
  terms: CommissionTerms,
): Promise<{ service: OtherRates; product: OtherRates }> {
  const own = { tenantId, professionalId: professional.id, commissionPaid: false };
  const rates = {
    service: effectiveCommissionRate(professional.commissionRate, terms.defaultRate),
    product: effectiveCommissionRate(professional.productCommissionRate, terms.productDefaultRate),
  };
  const visits = await db.appointment.groupBy({
    by: ["commissionRate"],
    where: { ...own, isTest: false, status: AppointmentStatus.completed, commissionRate: { not: null } },
    _count: { _all: true },
  });
  // Their part of other people's visits (commission-shares.ts).
  const parts = db.appointmentCommissionPart?.groupBy
    ? await db.appointmentCommissionPart.groupBy({
        by: ["commissionRate"],
        where: {
          ...own,
          commissionRate: { not: null },
          appointment: { isTest: false, status: AppointmentStatus.completed },
        },
        _count: { _all: true },
      })
    : [];
  const lines = await db.posSaleLine.groupBy({
    by: ["kind", "commissionRate"],
    where: { ...own, kind: { in: ["service", "product"] }, commissionRate: { not: null } },
    _count: { _all: true },
  });
  const of = (kind: "service" | "product"): OtherRates => {
    const counts = new Map<number, number>();
    for (const g of [...(kind === "service" ? [...visits, ...parts] : []), ...lines.filter((l: any) => l.kind === kind)]) {
      const rate = Number(g.commissionRate);
      if (rate !== rates[kind]) counts.set(rate, (counts.get(rate) ?? 0) + Number(g._count._all));
    }
    return {
      rate: rates[kind],
      others: [...counts].map(([rate, count]) => ({ rate, count })).sort((a, b) => a.rate - b.rate),
    };
  };
  return { service: of("service"), product: of("product") };
}

/** Moves them to the rate in force. Inside a transaction, like applyRateChanges. */
export async function applyRateToOtherPending(
  tx: Db,
  tenantId: string,
  professional: { id: string; commissionRate: unknown; productCommissionRate: unknown },
  terms: CommissionTerms,
): Promise<RateChangeResult> {
  const { service, product } = await pendingAtOtherRates(tx, tenantId, professional, terms);
  const changes: RateChange[] = [
    ...service.others.map((o) => ({ professionalId: professional.id, service: { from: o.rate, to: service.rate } })),
    ...product.others.map((o) => ({ professionalId: professional.id, product: { from: o.rate, to: product.rate } })),
  ];
  return applyRateChanges(tx, tenantId, changes, { includePending: true, doneOnly: true });
}

/** Their part of other people's visits before today, with no rate yet: it keeps the old one. */
async function keepPartRates(
  tx: Db,
  tenantId: string,
  professionalId: string,
  rate: number,
  today: Date,
): Promise<number> {
  if (!tx.appointmentCommissionPart) return 0;
  const visits: Array<{ id: string }> = await tx.appointment.findMany({
    where: {
      tenantId,
      professionalId: { not: professionalId },
      services: { some: { professionalId, status: { not: "cancelled" } } },
      scheduledDate: { lt: today },
      status: { notIn: NOT_DONE },
      commissionPaid: false,
      commissionParts: { none: { professionalId } },
      isTest: false,
    },
    select: { id: true },
  });
  await ensureCommissionParts(
    tx,
    tenantId,
    visits.map((v) => ({ appointmentId: v.id, professionalId, commissionRate: rate, commissionAmount: null })),
  );
  const { count } = await tx.appointmentCommissionPart.updateMany({
    where: {
      tenantId,
      professionalId,
      commissionPaid: false,
      commissionRate: null,
      appointment: { scheduledDate: { lt: today } },
    },
    data: { commissionRate: rate },
  });
  return visits.length + count;
}

/** Their parts at the old rate and not paid out yet, moved to the new one. */
async function moveParts(
  tx: Db,
  tenantId: string,
  professionalId: string,
  rate: { from: number; to: number },
  terms: CommissionTerms,
  doneOnly: boolean,
): Promise<number> {
  if (!tx.appointmentCommissionPart) return 0;
  const parts: any[] = await tx.appointmentCommissionPart.findMany({
    where: {
      tenantId,
      professionalId,
      commissionPaid: false,
      commissionRate: rate.from,
      ...(doneOnly ? { appointment: { status: AppointmentStatus.completed } } : {}),
    },
    select: {
      id: true,
      appointment: {
        select: { professionalId: true, status: true, totalAmount: true, commissionPaid: true, ...COMMISSION_SHARE_SELECT },
      },
    },
  });
  let moved = 0;
  for (const p of parts) {
    const share = commissionShareOf(p.appointment, professionalId);
    const { count } = await tx.appointmentCommissionPart.updateMany({
      where: { id: p.id, tenantId, commissionPaid: false },
      data: {
        commissionRate: rate.to,
        commissionAmount: share?.part
          ? commissionCents(catalogueCommissionBase(share.totalAmount, terms), rate.to)
          : null,
      },
    });
    moved += count;
  }
  return moved;
}

/** The till lines of a kind sold at the old rate and not paid out yet. */
async function moveLines(
  tx: Db,
  tenantId: string,
  professionalId: string,
  kind: "service" | "product",
  rate: { from: number; to: number },
): Promise<number> {
  const where = { tenantId, professionalId, kind, commissionPaid: false, commissionRate: rate.from };
  const lines: Array<{ id: string; commissionBaseCents: number }> = await tx.posSaleLine.findMany({
    where,
    select: { id: true, commissionBaseCents: true },
  });
  let moved = 0;
  for (const l of lines) {
    const { count } = await tx.posSaleLine.updateMany({
      where: { ...where, id: l.id },
      data: { commissionRate: rate.to, commissionAmount: commissionCents(Number(l.commissionBaseCents), rate.to) },
    });
    moved += count;
  }
  return moved;
}
