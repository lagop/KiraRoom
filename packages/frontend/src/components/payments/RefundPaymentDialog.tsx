"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import apiClient, { type Payment, type PaymentRefundResult } from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/use-toast";
import {
  formatEuros,
  methodLabel,
  parseEurosToCents,
  pickedLines,
  refundableCents,
  type RefundableSaleLine,
} from "@/lib/payments-format";
import { useTranslations } from "@/lib/use-translation";
import { useSalonMoney } from "@/lib/salon-money";
import { currencySymbol } from "@/lib/money-format";
import { RichText, bold } from "@/components/rich-text";

type RefundablePayment = Pick<Payment, "id" | "amount" | "status" | "method" | "refundedAmount" | "client"> &
  Partial<Pick<Payment, "metadata" | "appointmentId" | "type">>;

/** A payment the till took for a sale of its own (not a visit's, not a gift card): its lines can be picked. */
function tillSaleOf(payment: RefundablePayment | null): boolean {
  const saleId = payment?.metadata?.posSaleId;
  return typeof saleId === "string" && !!saleId && !payment?.appointmentId && payment?.type !== "gift_card";
}

const centsToInput = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

export interface RefundPaymentDialogProps {
  /** The payment to refund; null closes the dialog. */
  payment: RefundablePayment | null;
  onClose: () => void;
  /** After a refund was recorded: reload the list. */
  onRefunded?: (result: PaymentRefundResult) => void;
}

/**
 * Gives back all or part of a charge taken at the salon (cash, card
 * terminal, transfer or wallet) -- POST /payments/:id/refund, owner/admin.
 * The amount starts at everything that can still be refunded; a reason is
 * required. Nothing is sent to Stripe: these are charges taken in the salon,
 * the money is given back there.
 *
 * A payment of a till sale lists the sale's lines: the units picked are
 * given back (products return to stock) and the amount follows what they
 * are worth. An amount with no lines picked does not change the stock.
 *
 * When the visit already has its invoice issued, the invoice is not edited:
 * the dialog then says so and offers Facturas, where the rectificativa is
 * issued.
 */
export function RefundPaymentDialog({ payment, onClose, onRefunded }: RefundPaymentDialogProps) {
  const t = useTranslations();
  const money = useSalonMoney();
  const router = useRouter();
  const { toast } = useToast();
  const [amount, setAmount] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [invoice, setInvoice] = React.useState<PaymentRefundResult["invoice"]>(null);
  // Whether the refunded payment was a visit's: the dialog closes (payment
  // goes null) before the rectificativa notice shows.
  const [invoiceOfVisit, setInvoiceOfVisit] = React.useState(false);

  const [lines, setLines] = React.useState<RefundableSaleLine[]>([]);
  const [picks, setPicks] = React.useState<Record<string, number>>({});
  const [linesLoading, setLinesLoading] = React.useState(false);

  const left = payment ? refundableCents(payment) : 0;
  const picked = pickedLines(lines, picks);
  const pickedMax = Math.min(left, picked.valueCents);

  React.useEffect(() => {
    if (!payment) return;
    setAmount(centsToInput(refundableCents(payment)));
    setReason("");
    setError(null);
    setLines([]);
    setPicks({});
    if (!tillSaleOf(payment)) return;
    let live = true;
    setLinesLoading(true);
    apiClient
      .getPaymentRefundLines(payment.id)
      .then((r) => {
        if (live) setLines(r.lines.filter((l) => l.refundableQuantity > 0));
      })
      .catch(() => {
        // The amount alone still works: the lines are a help, not a requirement.
        if (live) setLines([]);
      })
      .finally(() => {
        if (live) setLinesLoading(false);
      });
    return () => {
      live = false;
    };
  }, [payment]);

  const pick = (line: RefundableSaleLine, quantity: number) => {
    const next = { ...picks, [line.id]: Math.max(0, Math.min(line.refundableQuantity, quantity)) };
    setPicks(next);
    const chosen = pickedLines(lines, next);
    // The amount follows the lines picked; none picked: back to all that is left.
    setAmount(centsToInput(chosen.lines.length ? Math.min(left, chosen.valueCents) : left));
  };

  const submit = async () => {
    if (!payment) return;
    const cents = parseEurosToCents(amount);
    if (cents === null) {
      setError(t("refundDialog.amountInvalid"));
      return;
    }
    if (cents > left) {
      setError(t("refundDialog.maxAmount", { amount: formatEuros(left) }));
      return;
    }
    const withLines = picked.lines.length > 0;
    if (withLines && cents > pickedMax) {
      setError(t("refundDialog.maxForLines", { amount: formatEuros(pickedMax) }));
      return;
    }
    if (!reason.trim()) {
      setError(t("refundDialog.reasonMissing"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await apiClient.refundPayment(payment.id, {
        // All that is left (or all the lines are worth): let the server work it out from its own figures.
        ...(cents === (withLines ? pickedMax : left) ? {} : { amount: cents }),
        ...(withLines ? { lines: picked.lines } : {}),
        reason: reason.trim(),
      });
      const restocked = (result.restocked ?? []).reduce((s, r) => s + r.quantity, 0);
      toast({
        title: cents === left ? t("refundDialog.refunded") : t("refundDialog.recorded"),
        description:
          t(payment.method === "wallet" ? "refundDialog.refundedToWallet" : "refundDialog.refundedAmount", {
            amount: formatEuros(cents),
          }) +
          (restocked
            ? ` ${restocked === 1 ? t("refundDialog.restockedOne") : t("refundDialog.restockedMany", { count: restocked })}`
            : ""),
      });
      onRefunded?.(result);
      onClose();
      if (result.rectificationNeeded && result.invoice) {
        setInvoiceOfVisit(!!payment.appointmentId);
        setInvoice(result.invoice);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("refundDialog.failed"));
    } finally {
      setSaving(false);
    }
  };

  const client = payment?.client ? `${payment.client.firstName} ${payment.client.lastName}`.trim() : null;

  return (
    <>
      <ConfirmDialog
        open={!!payment}
        title={payment ? t("refundDialog.title", { amount: formatEuros(payment.amount) }) : ""}
        description={
          payment && (
            <div className="space-y-3">
              <p>
                <RichText
                  text={t("refundDialog.summary")}
                  params={{
                    method: `${methodLabel(payment.method)}${client ? ` · ${client}` : ""}`,
                    amount: formatEuros(left),
                    refunded: payment.refundedAmount
                      ? t("refundDialog.alreadyRefunded", { amount: formatEuros(payment.refundedAmount) })
                      : "",
                    wallet: payment.method === "wallet" ? t("refundDialog.backToWallet") : "",
                  }}
                  marks={bold}
                />
              </p>
              {linesLoading && <p className="text-xs text-gray-500">{t("refundDialog.linesLoading")}</p>}
              {lines.length > 0 && (
                <fieldset className="space-y-2 rounded-md border border-gray-200 p-3">
                  <legend className="px-1 text-xs font-medium text-gray-700">{t("refundDialog.linesLegend")}</legend>
                  <ul className="space-y-2">
                    {lines.map((line) => (
                      <li key={line.id} className="flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{line.description}</span>
                          <span className="block text-xs text-gray-500">
                            {t("refundDialog.lineDetail", {
                              kind: line.kind === "product" ? t("refundDialog.product") : t("refundDialog.service"),
                              left: line.refundableQuantity,
                              quantity: line.quantity,
                              amount: formatEuros(line.refundableCents),
                            })}
                          </span>
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={line.refundableQuantity}
                          step={1}
                          value={picks[line.id] ?? 0}
                          onChange={(e) => pick(line, Math.floor(Number(e.target.value) || 0))}
                          className="w-16 rounded-md border border-gray-300 px-2 py-1 text-right text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                          aria-label={t("refundDialog.unitsAria", { line: line.description })}
                        />
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-gray-500">
                    {picked.lines.length
                      ? t("refundDialog.pickedValue", { amount: formatEuros(picked.valueCents) })
                      : t("refundDialog.noLines")}
                  </p>
                </fieldset>
              )}
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-700">{t("refundDialog.amountLabel", { currency: currencySymbol(money) })}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  aria-label={t("refundDialog.amountAria")}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-700">{t("refundDialog.reason")}</span>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  rows={2}
                  placeholder={t("refundDialog.reasonPlaceholder")}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>
              {error && (
                <p role="alert" className="text-xs text-red-700">
                  {error}
                </p>
              )}
            </div>
          )
        }
        confirmLabel={t("refundDialog.confirm")}
        cancelLabel={t("refundDialog.cancel")}
        destructive
        loading={saving}
        onCancel={onClose}
        onConfirm={submit}
      />
      <ConfirmDialog
        open={!!invoice}
        title={t("refundDialog.rectifyTitle")}
        description={
          invoice ? (
            <RichText
              text={t(invoiceOfVisit ? "refundDialog.rectifyVisit" : "refundDialog.rectifySale")}
              params={{ number: invoice.number }}
              marks={bold}
            />
          ) : undefined
        }
        confirmLabel={t("refundDialog.goToInvoices")}
        cancelLabel={t("refundDialog.later")}
        onCancel={() => setInvoice(null)}
        onConfirm={() => {
          setInvoice(null);
          router.push("/dashboard/billing/invoices");
        }}
      />
    </>
  );
}
