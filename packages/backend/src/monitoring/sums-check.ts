import { Prisma } from "@prisma/client";

/**
 * The figures that must agree with each other, whatever the salon does.
 * Each check is a query that returns the rows where they do not: `id` of the
 * record, the salon, and the figures (cents) that should have been equal.
 * Read only. Raw SQL is not scoped to one salon: that is the point.
 *
 * `since`: only what was written after it, so the nightly run is short and
 * an old difference already looked at is not told again.
 */
export interface SumsRow {
  id: string;
  tenantId: string;
  detail: string;
}

export interface SumsCheck {
  key: string;
  title: string;
  sql: (since: Date) => Prisma.Sql;
}

export const MAX_ROWS_PER_CHECK = 50;
const LIMIT = Prisma.sql`LIMIT ${MAX_ROWS_PER_CHECK}`;
/** Money given back on a payment. */
const REFUNDED = Prisma.sql`coalesce((SELECT sum(r.amount) FROM refunds r WHERE r."paymentId" = p.id AND r.status = 'succeeded'), 0)`;
const TAX_OF_INVOICE = Prisma.sql`(SELECT coalesce(sum((x->>'taxCents')::int), 0) FROM jsonb_array_elements(i."taxBreakdown"::jsonb) x)`;

export const SUMS_CHECKS: SumsCheck[] = [
  {
    key: "sale_lines",
    title: "Ventas cuyo total no es la suma de sus líneas",
    sql: (since) => Prisma.sql`
      SELECT s.id, s."tenantId", concat('venta ', s."totalCents", ', líneas ', sum(l."totalCents")) AS detail
      FROM pos_sales s JOIN pos_sale_lines l ON l."saleId" = s.id
      WHERE s."createdAt" >= ${since}
      GROUP BY s.id HAVING s."totalCents" <> sum(l."totalCents") ${LIMIT}`,
  },
  {
    key: "sale_payments",
    title: "Ventas cuyo total no es lo que se cobró",
    sql: (since) => Prisma.sql`
      SELECT s.id, s."tenantId", concat('venta ', s."totalCents", ', cobros ', coalesce(sum(p.amount), 0)) AS detail
      FROM pos_sales s
      LEFT JOIN payments p ON p."tenantId" = s."tenantId" AND p.metadata->>'posSaleId' = s.id AND p.status IN ('paid', 'refunded')
      WHERE s."createdAt" >= ${since}
      GROUP BY s.id HAVING s."totalCents" <> coalesce(sum(p.amount), 0) ${LIMIT}`,
  },
  {
    key: "appointment_paid",
    title: "Citas cuyo «Pagado» no es lo cobrado menos lo devuelto",
    sql: (since) => Prisma.sql`
      SELECT a.id, a."tenantId", concat('la cita dice ', a."amountPaid", ', cobrado menos devuelto ', sum(x.net)) AS detail
      FROM appointments a
      JOIN LATERAL (
        SELECT CASE WHEN p.status IN ('paid', 'refunded') THEN p.amount - ${REFUNDED} ELSE 0 END AS net
        FROM payments p WHERE p."appointmentId" = a.id
      ) x ON true
      WHERE a."updatedAt" >= ${since}
      GROUP BY a.id HAVING a."amountPaid" <> sum(x.net) ${LIMIT}`,
  },
  {
    key: "refund_over_payment",
    title: "Cobros de los que se ha devuelto más de lo cobrado",
    sql: (since) => Prisma.sql`
      SELECT p.id, p."tenantId", concat('cobrado ', p.amount, ', devuelto ', sum(r.amount)) AS detail
      FROM payments p JOIN refunds r ON r."paymentId" = p.id AND r.status <> 'failed'
      WHERE p.id IN (SELECT "paymentId" FROM refunds WHERE "createdAt" >= ${since})
      GROUP BY p.id HAVING sum(r.amount) > p.amount ${LIMIT}`,
  },
  {
    key: "charged_twice",
    title: "Posibles cobros repetidos: misma cita, importe y forma de pago en menos de diez minutos",
    // The parts of one sale (two people paying half each) are not a repeat.
    sql: (since) => Prisma.sql`
      SELECT b.id, b."tenantId", concat('cita ', a."appointmentId", ', ', a.amount, ' ', a.method) AS detail
      FROM payments a
      JOIN payments b ON b."appointmentId" = a."appointmentId" AND b.id <> a.id AND b.amount = a.amount AND b.method = a.method
        AND (b."createdAt", b.id) > (a."createdAt", a.id) AND b."createdAt" < a."createdAt" + interval '10 minutes'
      WHERE a.status = 'paid' AND b.status = 'paid' AND b."createdAt" >= ${since}
        AND a.metadata->>'posSaleId' IS DISTINCT FROM b.metadata->>'posSaleId' ${LIMIT}`,
  },
  {
    key: "invoice_tax",
    title: "Facturas cuyo total no es la base más el impuesto",
    sql: (since) => Prisma.sql`
      SELECT i.id, i."tenantId", concat(i.series, ' ', i.number, ': total ', i."totalCents", ', base ', i."subtotalCents", ', impuesto ', ${TAX_OF_INVOICE}) AS detail
      FROM invoices i
      WHERE i."createdAt" >= ${since} AND i."totalCents" <> i."subtotalCents" + ${TAX_OF_INVOICE} ${LIMIT}`,
  },
  {
    key: "invoice_lines",
    title: "Facturas cuyo total no es la suma de sus líneas",
    // Each line is rounded on its own: a cent of difference per line is not a fault.
    sql: (since) => Prisma.sql`
      SELECT i.id, i."tenantId", concat(i.series, ' ', i.number, ': total ', i."totalCents", ', líneas ', sum(l."totalCents")) AS detail
      FROM invoices i JOIN invoice_lines l ON l."invoiceId" = i.id
      WHERE i."createdAt" >= ${since}
      GROUP BY i.id HAVING abs(i."totalCents" - sum(l."totalCents")) > count(*) ${LIMIT}`,
  },
  {
    key: "invoice_numbers",
    title: "Series de facturas con números que faltan o se repiten",
    sql: (since) => Prisma.sql`
      SELECT f.id, f."tenantId", concat('serie ', f.series, ' de ', f.year, ': va por la ', f."lastNumber", ', hay ', c.n, ' y la mayor es la ', c.top) AS detail
      FROM fiscal_sequences f
      JOIN LATERAL (
        SELECT count(*) AS n, max(split_part(i.number, '-', 2)::int) AS top, max(i."createdAt") AS last
        FROM invoices i
        WHERE i."tenantId" = f."tenantId" AND i.series = f.series AND i.number ~ ('^' || f.year || '-[0-9]+$')
      ) c ON true
      WHERE c.last >= ${since} AND (f."lastNumber" <> c.n OR f."lastNumber" <> c.top) ${LIMIT}`,
  },
  {
    key: "cash_session",
    title: "Cierres de caja cuyo efectivo esperado no es el que sale de sus movimientos",
    // The same sum as pos/cash-session-math.ts (expectedCashCents), made again from the rows.
    sql: (since) => Prisma.sql`
      SELECT c.id, c."tenantId", concat('se cerró esperando ', c."expectedCashCents", ', los movimientos suman ', x.expected, ', contado ', c."countedCashCents", ', descuadre ', c."discrepancyCents") AS detail
      FROM cash_sessions c
      CROSS JOIN LATERAL (SELECT c."openingFloatCents"
        + coalesce((SELECT sum(p.amount) FROM payments p WHERE p."cashSessionId" = c.id AND p.method = 'cash' AND p.status IN ('paid', 'refunded')), 0)
        - coalesce((SELECT sum(r.amount) FROM refunds r JOIN payments p ON p.id = r."paymentId" WHERE r."cashSessionId" = c.id AND p.method = 'cash' AND r.status = 'succeeded'), 0)
        + coalesce((SELECT sum(CASE WHEN w.type = 'debit' THEN -abs(w.amount) ELSE w.amount END) FROM wallet_transactions w WHERE w."cashSessionId" = c.id AND w.method = 'cash'), 0)
        + coalesce((SELECT sum(CASE WHEN m.type = 'in' THEN m."amountCents" ELSE -m."amountCents" END) FROM cash_movements m WHERE m."sessionId" = c.id), 0)
        AS expected) x
      WHERE c.status = 'closed' AND c."closedAt" >= ${since}
        AND (c."expectedCashCents" <> x.expected OR c."discrepancyCents" <> c."countedCashCents" - c."expectedCashCents") ${LIMIT}`,
  },
  {
    key: "wallet_balance",
    title: "Monederos cuyo saldo no es el de su último movimiento",
    sql: (since) => Prisma.sql`
      SELECT w.id, w."tenantId", concat('saldo ', w.balance, ', último movimiento ', l.after) AS detail
      FROM client_wallets w
      JOIN LATERAL (
        SELECT x."balanceAfter" AS after FROM wallet_transactions x
        WHERE x."walletId" = w.id AND x.type IN ('credit', 'debit') ORDER BY x."createdAt" DESC LIMIT 1
      ) l ON true
      WHERE w."updatedAt" >= ${since} AND (w.balance <> l.after OR w.balance < 0) ${LIMIT}`,
  },
  {
    key: "gift_card_balance",
    title: "Tarjetas regalo cuyo saldo no es el de su último movimiento",
    sql: (since) => Prisma.sql`
      SELECT g.id, g."tenantId", concat('saldo ', g."currentBalance", ' de ', g."initialAmount", ', último movimiento ', l.after) AS detail
      FROM gift_cards g
      LEFT JOIN LATERAL (
        SELECT x."balanceAfter" AS after FROM gift_card_transactions x
        WHERE x."giftCardId" = g.id AND x."balanceAfter" IS NOT NULL ORDER BY x."createdAt" DESC LIMIT 1
      ) l ON true
      WHERE g."updatedAt" >= ${since} AND (g."currentBalance" < 0 OR g."currentBalance" <> coalesce(l.after, g."currentBalance")) ${LIMIT}`,
  },
  {
    key: "commission_payout",
    title: "Comisiones pagadas cuyo importe no es la suma de sus citas y ajustes",
    // Its own visits and its part of others'. The payout keeps the whole
    // commission of each, so it is only comparable when nothing of them was
    // given back; nor are the amounts of till lines kept one by one.
    sql: (since) => Prisma.sql`
      SELECT p.id, p."tenantId", concat('pagado ', p."amountCents", ', suma ', x.total) AS detail
      FROM commission_payouts p
      CROSS JOIN LATERAL (SELECT
        coalesce((SELECT sum((e->>'amount')::numeric) FROM jsonb_array_elements(coalesce(p.items->'appointments', '[]'::jsonb) || coalesce(p.items->'parts', '[]'::jsonb)) e), 0)
        + coalesce((SELECT sum(d.amount) FROM commission_adjustments d WHERE d.id IN (SELECT jsonb_array_elements_text(p.items->'adjustments'))), 0)
        AS total) x
      WHERE p."createdAt" >= ${since} AND p."undoneAt" IS NULL AND jsonb_array_length(coalesce(p.items->'lines', '[]'::jsonb)) = 0
        AND abs(p."amountCents" - x.total) > p."itemCount"
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(coalesce(p.items->'appointments', '[]'::jsonb) || coalesce(p.items->'parts', '[]'::jsonb)) e
          JOIN payments q ON q."appointmentId" = e->>'id' JOIN refunds r ON r."paymentId" = q.id AND r.status = 'succeeded'
        ) ${LIMIT}`,
  },
  {
    key: "other_salon",
    title: "Fichas de un salón enlazadas a otro salón",
    sql: (since) => Prisma.sql`
      SELECT * FROM (
        SELECT a.id, a."tenantId", 'cita con clienta de otro salón' AS detail FROM appointments a JOIN clients c ON c.id = a."clientId" WHERE a."updatedAt" >= ${since} AND c."tenantId" <> a."tenantId"
        UNION ALL SELECT a.id, a."tenantId", 'cita con servicio de otro salón' FROM appointments a JOIN services s ON s.id = a."serviceId" WHERE a."updatedAt" >= ${since} AND s."tenantId" <> a."tenantId"
        UNION ALL SELECT a.id, a."tenantId", 'cita con profesional de otro salón' FROM appointments a JOIN professionals f ON f.id = a."professionalId" WHERE a."updatedAt" >= ${since} AND f."tenantId" <> a."tenantId"
        UNION ALL SELECT p.id, p."tenantId", 'cobro de una cita de otro salón' FROM payments p JOIN appointments a ON a.id = p."appointmentId" WHERE p."createdAt" >= ${since} AND a."tenantId" <> p."tenantId"
        UNION ALL SELECT v.id, v."tenantId", 'venta a una clienta de otro salón' FROM pos_sales v JOIN clients c ON c.id = v."clientId" WHERE v."createdAt" >= ${since} AND c."tenantId" <> v."tenantId"
        UNION ALL SELECT i.id, i."tenantId", 'factura a una clienta de otro salón' FROM invoices i JOIN clients c ON c.id = i."recipientId" WHERE i."createdAt" >= ${since} AND i."recipientType" = 'client' AND c."tenantId" <> i."tenantId"
      ) t ${LIMIT}`,
  },
  {
    key: "double_booked",
    title: "Profesionales con dos citas a la vez",
    // What is still ahead. Each service of a visit is its professional's; a
    // visit without service rows is one block. While a colour takes, the
    // professional is free ('processing').
    sql: (since) => Prisma.sql`
      WITH blocks AS (
        SELECT a.id, a."tenantId", a."updatedAt", s."professionalId" AS who, s."scheduledStart" AS starts, s."scheduledEnd" AS ends
        FROM appointments a JOIN appointment_services s ON s."appointmentId" = a.id
        WHERE a.status IN ('pending', 'confirmed', 'in_progress') AND a."startTime" > now() AND s.type <> 'processing' AND s."scheduledStart" IS NOT NULL
        UNION ALL
        SELECT a.id, a."tenantId", a."updatedAt", a."professionalId", a."startTime", a."startTime" + a.duration * interval '1 minute'
        FROM appointments a
        WHERE a.status IN ('pending', 'confirmed', 'in_progress') AND a."startTime" > now()
          AND NOT EXISTS (SELECT 1 FROM appointment_services s WHERE s."appointmentId" = a.id AND s."scheduledStart" IS NOT NULL)
      )
      SELECT DISTINCT ON (x.id, y.id) x.id, x."tenantId", concat('con la cita ', y.id, ', el ', to_char(y.starts, 'YYYY-MM-DD HH24:MI'), ' UTC') AS detail
      FROM blocks x JOIN blocks y ON y.who = x.who AND x.id < y.id AND x.starts < y.ends AND y.starts < x.ends
      WHERE greatest(x."updatedAt", y."updatedAt") >= ${since} ${LIMIT}`,
  },
];
