"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import apiClient, { type PosReceipt } from "@/lib/api";
import { methodLabel } from "@/lib/payments-format";
import { euros } from "@/lib/pos-cart";
import { grossCents, receiptParts, type ReceiptLine } from "@/lib/pos-receipt";
import { useTranslations } from "@/lib/use-translation";
import { useSalonMoney } from "@/lib/salon-money";

interface SaleReceiptProps {
  saleId: string;
  /** The client's email, offered for "Enviar por email". */
  clientEmail?: string | null;
  /** Owner and managers: sending an invoice is theirs (the API agrees). */
  canEmail?: boolean;
  onClose: () => void;
}

/**
 * The ticket of a sale, after it is charged: the legal minimum of a
 * simplified invoice (the salon's name, NIF and address, the invoice
 * number, date and time, the lines, the VAT rate and amount, the total).
 * "Imprimir" prints only the ticket, 80 mm wide (thermal printers);
 * "Enviar por email" sends the sale's invoice (POST /invoices/:id/email).
 * Charged while the salon invoiced with another system, it is a "Recibo de
 * cobro" and says it is no invoice.
 */
export default function SaleReceipt({ saleId, clientEmail, canEmail, onClose }: SaleReceiptProps) {
  const t = useTranslations();
  const money = useSalonMoney();
  const [receipt, setReceipt] = useState<PosReceipt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qrSvg, setQrSvg] = useState("");
  const [email, setEmail] = useState(clientEmail ?? "");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    apiClient
      .getPosReceipt(saleId)
      .then((r) => alive && setReceipt(r))
      .catch((e) => alive && setError(e instanceof Error ? e.message : t("pos.receipt.load_failed")));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saleId]);

  // Orden HAC/1177/2024 arts. 20-21: at the start of the invoice, 30-40 mm.
  const qrUrl = receipt?.invoice?.qrUrl;
  useEffect(() => {
    let alive = true;
    if (!qrUrl) {
      setQrSvg("");
      return;
    }
    QRCode.toString(qrUrl, { type: "svg", errorCorrectionLevel: "M", margin: 0 })
      .then((svg) => alive && setQrSvg(svg))
      .catch(() => alive && setQrSvg(""));
    return () => {
      alive = false;
    };
  }, [qrUrl]);

  const send = async () => {
    if (!receipt?.invoice) return;
    setSending(true);
    setSent(null);
    setError(null);
    try {
      const out = await apiClient.emailInvoice(receipt.invoice.id, email.trim() || undefined);
      setSent(out.sent ? t("pos.receipt.sent_to", { email: out.to }) : t("pos.receipt.send_failed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("pos.receipt.send_failed"));
    } finally {
      setSending(false);
    }
  };

  // The salon invoices with another system: this only says what was paid.
  const notAnInvoice = !!receipt?.externalInvoicing && !receipt.invoice;
  const parts = receipt ? receiptParts(receipt) : null;
  const printLine = (l: ReceiptLine, i: number) => (
    <div key={i} className="mb-1">
      <div className="flex justify-between gap-2">
        <span className="break-words">
          {l.quantity > 1 ? `${l.quantity} × ` : ""}
          {l.description}
        </span>
        <span className="whitespace-nowrap">{euros(grossCents(l), money)}</span>
      </div>
      {l.discountCents > 0 && (
        <div className="flex justify-between text-xs">
          <span>  Descuento</span>
          <span>−{euros(l.discountCents, money)}</span>
        </div>
      )}
      {l.visitInvoice && <div className="text-xs">  Factura {l.visitInvoice}</div>}
      {l.kind === "gift_card" && <div className="text-xs">  Sin impuestos (tarjeta regalo)</div>}
    </div>
  );
  const pointsRow = (cents: number) =>
    cents > 0 && (
      <div className="flex justify-between">
        <span>Descuento por puntos</span>
        <span>−{euros(cents, money)}</span>
      </div>
    );
  const taxRow = (b: { rate: number; baseCents: number; taxCents: number }) => (
    <div key={b.rate} className="flex justify-between text-xs">
      <span>
        {receipt?.taxLabel} {b.rate} % sobre {euros(b.baseCents, money)}
      </span>
      <span>{euros(b.taxCents, money)}</span>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:static print:bg-transparent print:p-0">
      <style>{`
        @media print {
          @page { size: 80mm auto; margin: 3mm; }
          body * { visibility: hidden !important; }
          #pos-receipt, #pos-receipt * { visibility: visible !important; }
          #pos-receipt { position: absolute; left: 0; top: 0; width: 74mm; font-size: 11px; box-shadow: none; }
          .pos-receipt-actions { display: none !important; }
        }
      `}</style>
      <div className="w-full max-w-sm max-h-[90vh] overflow-y-auto rounded-lg bg-white shadow-xl">
        <div id="pos-receipt" className="p-4 font-mono text-sm text-gray-900">
          {!receipt && !error && <div className="py-6 text-center text-gray-500">{t("pos.receipt.loading")}</div>}
          {receipt && (
            <>
              {qrSvg && (
                <div className="mb-2 flex flex-col items-center gap-1 text-center">
                  <div>QR tributario:</div>
                  {/* The SVG comes from the qrcode library, not from user input. */}
                  <div style={{ width: "35mm", height: "35mm" }} className="[&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qrSvg }} />
                  <div>VERI*FACTU</div>
                </div>
              )}
              <div className="text-center">
                <div className="font-bold">{receipt.salon.name}</div>
                {receipt.salon.tradeName && receipt.salon.tradeName !== receipt.salon.name && <div>{receipt.salon.tradeName}</div>}
                {receipt.salon.taxId && <div>NIF {receipt.salon.taxId}</div>}
                {receipt.salon.address && <div>{receipt.salon.address}</div>}
                {receipt.salon.phone && <div>Tel. {receipt.salon.phone}</div>}
              </div>
              <div className="my-2 border-t border-dashed" />
              <div>
                {receipt.invoice ? (
                  <>
                    {receipt.invoice.full ? "Factura" : "Factura simplificada"} {receipt.invoice.number}
                  </>
                ) : receipt.externalInvoicing ? (
                  "Recibo de cobro"
                ) : (
                  "Ticket de venta"
                )}
              </div>
              <div>
                {receipt.date} {receipt.time}
              </div>
              {receipt.invoice?.full && receipt.invoice.recipientName && (
                <div>
                  {receipt.invoice.recipientName}
                  {receipt.invoice.recipientTaxId ? ` · NIF ${receipt.invoice.recipientTaxId}` : ""}
                </div>
              )}
              <div className="my-2 border-t border-dashed" />
              {parts?.invoiced.map(printLine)}
              {pointsRow(parts?.invoicedLoyaltyCents ?? 0)}
              {parts?.split && receipt.invoice && (
                <>
                  {/* The invoice's own total: the visit below is not on it. */}
                  <div className="flex justify-between font-bold">
                    <span>Total {receipt.invoice.full ? "factura" : "factura simplificada"}</span>
                    <span>{euros(receipt.invoice.totalCents ?? 0, money)}</span>
                  </div>
                  {(receipt.invoice.taxBreakdown ?? []).map(taxRow)}
                  <div className="text-xs">{receipt.taxNote}</div>
                  <div className="my-2 border-t border-dashed" />
                  <div className="font-bold">No incluido en la factura {receipt.invoice.number}</div>
                  {parts.rest.map(printLine)}
                  {pointsRow(parts.restLoyaltyCents)}
                </>
              )}
              <div className="my-2 border-t border-dashed" />
              {receipt.promotion && receipt.promotion.discountCents > 0 && (
                // Already in the lines' discounts: named, not taken off again.
                <div className="text-xs">
                  Código {receipt.promotion.code} aplicado: −{euros(receipt.promotion.discountCents, money)}, ya descontado arriba
                </div>
              )}
              <div className="flex justify-between text-base font-bold">
                <span>{parts?.split ? "TOTAL COBRADO" : "TOTAL"}</span>
                <span>{euros(receipt.totalCents, money)}</span>
              </div>
              {/* A receipt that is no invoice does not break the tax down as one. */}
              {!parts?.split && !notAnInvoice && receipt.taxBreakdown.map(taxRow)}
              {receipt.taxNote && <div className="text-xs">{receipt.taxNote}</div>}
              <div className="my-2 border-t border-dashed" />
              {receipt.payments.map((p, i) => (
                <div key={i} className="flex justify-between">
                  <span>{methodLabel(p.method)}</span>
                  <span>{euros(p.amount, money)}</span>
                </div>
              ))}
              {receipt.changeCents > 0 && (
                <>
                  <div className="flex justify-between">
                    <span>Entregado</span>
                    <span>{euros(receipt.tenderedCents, money)}</span>
                  </div>
                  <div className="flex justify-between font-bold">
                    <span>Cambio</span>
                    <span>{euros(receipt.changeCents, money)}</span>
                  </div>
                </>
              )}
              {receipt.giftCards.length > 0 && (
                <>
                  <div className="my-2 border-t border-dashed" />
                  {receipt.giftCards.map((g) => (
                    <div key={g.code}>
                      Tarjeta regalo {g.code}: {euros(g.amountCents, money)}
                    </div>
                  ))}
                </>
              )}
              {/* Loyalty points: earned on this sale, the balance now, the expiry rule. */}
              {receipt.loyalty && (
                <>
                  <div className="my-2 border-t border-dashed" />
                  {receipt.loyalty.pointsEarned > 0 && <div>Puntos ganados: +{receipt.loyalty.pointsEarned}</div>}
                  <div className={receipt.loyalty.balance < 0 ? "text-red-700" : undefined}>
                    Saldo de puntos: {receipt.loyalty.balance}
                  </div>
                  {receipt.loyalty.expiryRule && <div className="text-xs">{receipt.loyalty.expiryRule}</div>}
                </>
              )}
              {notAnInvoice && (
                <div className="mt-3 text-center text-xs font-bold">Este recibo no es una factura. Pídela en el salón.</div>
              )}
              <div className="mt-3 text-center text-xs">Gracias por tu visita</div>
            </>
          )}
        </div>

        <div className="pos-receipt-actions space-y-3 border-t p-4">
          {error && (
            <div role="alert" className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">
              {error}
            </div>
          )}
          {canEmail && receipt?.invoice && (
            <div className="flex items-center gap-2">
              <input
                type="email"
                aria-label={t("pos.receipt.email_aria")}
                placeholder={t("pos.receipt.email_placeholder")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="flex-1 rounded border px-2 py-1 text-sm"
              />
              <button
                type="button"
                onClick={() => void send()}
                disabled={sending || (!email.trim() && !clientEmail)}
                className="rounded bg-gray-800 px-3 py-1 text-sm text-white hover:bg-gray-900 disabled:opacity-50"
              >
                {sending ? t("pos.receipt.sending") : t("pos.receipt.send")}
              </button>
            </div>
          )}
          {sent && <div className="text-xs text-green-700">{sent}</div>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded border px-4 py-2 text-sm hover:bg-gray-50">
              {t("pos.receipt.close")}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={!receipt}
              className="rounded bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700 disabled:bg-blue-300"
            >
              {t("pos.receipt.print")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
