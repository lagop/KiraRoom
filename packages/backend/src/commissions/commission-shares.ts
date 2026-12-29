import { allocateCents } from "../pos/pos-discounts";
import { freesProfessional, isLiveRow, rowService, toCents } from "../appointments/visit-totals";

/**
 * Who earns what of a visit.
 *
 * A visit names one professional, and its commission went whole to them even
 * when somebody else did one of its services: the colourist earned on the
 * blow-dry and whoever did it earned nothing, while Analytics did share the
 * visit out (visitParts). Now each professional earns on the services they
 * did, the visit's total shared over them by the price each was booked at
 * (so a discount is shared too), in whole cents that add up.
 *
 *   - The main professional's commission stays in the visit's own columns, on
 *     their share. A visit they did alone is exactly as before.
 *   - The others' is an AppointmentCommissionPart each, written when the
 *     visit is completed and paid, or when one of them is paid.
 *   - A visit paid out before the parts existed (`commissionPaid`, no rows)
 *     stays as it was paid: whole on the main professional.
 */

/** The parts and rows of a visit, for Prisma selects and includes. */
export const COMMISSION_SHARE_SELECT = {
  services: {
    orderBy: { order: "asc" },
    select: {
      id: true,
      professionalId: true,
      type: true,
      status: true,
      serviceName: true,
      servicePrice: true,
      serviceDuration: true,
      service: { select: { name: true, price: true, duration: true } },
    },
  },
  commissionParts: {
    select: { id: true, professionalId: true, commissionRate: true, commissionAmount: true, commissionPaid: true },
  },
} as const;

export interface CommissionPart {
  id: string;
  professionalId: string;
  commissionRate: unknown;
  commissionAmount: unknown;
  commissionPaid: boolean;
}

export interface CommissionShare {
  professionalId: string;
  /** The visit's own professional: the commission is in the visit's columns. */
  main: boolean;
  /** Their share of the visit's total (catalogue cents). */
  totalAmount: number;
  /** The services they did, or null when the visit is theirs alone. */
  serviceName: string | null;
  /** Their row, for someone who is not the main professional. */
  part?: CommissionPart;
}

interface VisitWithShares {
  professionalId?: string | null;
  totalAmount?: unknown;
  commissionPaid?: boolean | null;
  services?: any[] | null;
  commissionParts?: CommissionPart[] | null;
}

/** The visit's commission, shared over the professionals who did it; the main one first. */
export function commissionShares(apt: VisitWithShares): CommissionShare[] {
  const total = Math.round(Number(apt.totalAmount ?? 0)) || 0;
  const mainId = apt.professionalId ?? "";
  const parts = apt.commissionParts ?? [];
  const whole: CommissionShare[] = [{ professionalId: mainId, main: true, totalAmount: total, serviceName: null }];
  if (apt.commissionPaid && parts.length === 0) return whole;

  const rows = (apt.services ?? []).filter((r) => isLiveRow(r) && !freesProfessional(r));
  const who = rows.map((r) => (r.professionalId as string | null) ?? mainId);
  // One service is the visit's own professional's, as in Analytics.
  if (rows.length < 2 || who.every((id) => id === mainId)) return whole;

  const prices = rows.map((r) => toCents(rowService(r)?.price));
  const cents = allocateCents(total, prices.some((p) => p > 0) ? prices : rows.map(() => 1));
  return [mainId, ...new Set(who.filter((id) => id !== mainId))].map((id) => {
    const own = rows.flatMap((r, i) => (who[i] === id ? [{ row: r, cents: cents[i] }] : []));
    return {
      professionalId: id,
      main: id === mainId,
      totalAmount: own.reduce((sum, o) => sum + o.cents, 0),
      serviceName: own.map((o) => rowService(o.row)?.name).filter(Boolean).join(" + ") || null,
      ...(id === mainId ? {} : { part: parts.find((p) => p.professionalId === id) }),
    };
  });
}

/** One professional's share of a visit, or null if they have none. */
export function commissionShareOf(apt: VisitWithShares, professionalId: string): CommissionShare | null {
  const own = commissionShares(apt).find((s) => s.professionalId === professionalId);
  // The main professional may have done none of its services: nothing earned.
  return own && (own.serviceName !== null || own.main) ? own : null;
}

/**
 * The commission columns of a share, as appointmentCommission reads them: the
 * visit's own for its main professional, their part's for the others. The
 * visit's rate ("Comisión" of the visit) is the main professional's only.
 */
export function shareCommissionFields(apt: any, share: CommissionShare) {
  const from = share.main ? apt : share.part;
  return {
    totalAmount: share.totalAmount,
    commissionRate: from?.commissionRate ?? null,
    commissionAmount: from?.commissionAmount ?? null,
    commissionPaid: from?.commissionPaid ?? false,
  };
}

/** Visits where a professional is not the main one but may earn a part. */
export function helpedVisitsWhere(professionalId: string) {
  return {
    professionalId: { not: professionalId },
    services: { some: { professionalId, status: { not: "cancelled" as const } } },
    // Paid out whole before the parts existed: nothing left for the others.
    OR: [{ commissionPaid: false }, { commissionParts: { some: { professionalId } } }],
  };
}

/**
 * Writes the missing parts of a visit, so that its commission is known to be
 * shared once its main professional is paid. Rows already there stay.
 */
export async function ensureCommissionParts(
  db: any,
  tenantId: string,
  rows: Array<{ appointmentId: string; professionalId: string; commissionRate: number | null; commissionAmount: number | null }>,
): Promise<void> {
  if (rows.length === 0 || !db.appointmentCommissionPart?.createMany) return;
  await db.appointmentCommissionPart.createMany({
    data: rows.map((r) => ({ tenantId, ...r })),
    skipDuplicates: true,
  });
}
