"use client";

import { useEffect, useState } from "react";
import apiClient from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useTranslations } from "@/lib/use-translation";
import { useExternalInvoicing } from "@/lib/use-external-invoicing";

type InvoiceRef = { id: string; series: string; number: string };

/**
 * «Hacer factura» of a charged visit, for a client who asks for one while
 * the automatic invoices are off. A visit that has its invoice (its own, or
 * the ticket of its till sale) shows it instead; asked for twice, the server
 * answers with the same one. A salon that invoices with another system gets
 * no button, only the invoice a visit already has.
 */
export function AppointmentInvoiceButton({
  appointmentId,
  eager = false,
  className = "text-sm font-medium text-indigo-600 hover:text-indigo-800",
}: {
  appointmentId: string;
  /** Look for its invoice right away (one visit on screen), not at the click (a list). */
  eager?: boolean;
  className?: string;
}) {
  const t = useTranslations();
  const external = useExternalInvoicing();
  const [invoice, setInvoice] = useState<InvoiceRef | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(eager);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!eager) return;
    let live = true;
    setInvoice(null);
    apiClient
      .getAppointmentInvoice(appointmentId)
      .then((r) => live && setInvoice(r.invoice))
      .catch(() => undefined)
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [appointmentId, eager]);

  const failed = (err: unknown) => setError(err instanceof Error && err.message ? err.message : t("invoices.visit.failed"));

  const ask = async () => {
    setError(null);
    setBusy(true);
    try {
      const found = (await apiClient.getAppointmentInvoice(appointmentId)).invoice;
      if (found) setInvoice(found);
      else setAsking(true);
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const issue = async () => {
    setBusy(true);
    try {
      await apiClient.generateInvoiceFromAppointment(appointmentId);
      setInvoice((await apiClient.getAppointmentInvoice(appointmentId)).invoice);
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };

  const download = async () => {
    if (!invoice) return;
    setError(null);
    try {
      const { blob, filename } = await apiClient.downloadInvoiceFile(
        invoice.id,
        "pdf",
        `factura-${invoice.series}${invoice.number}.pdf`,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      failed(err);
    }
  };

  if (external && !invoice) return null;

  return (
    <span className="inline-flex flex-col items-end gap-1">
      {invoice ? (
        <button type="button" onClick={() => void download()} className={className}>
          {t("invoices.visit.download", { number: `${invoice.series}${invoice.number}` })}
        </button>
      ) : (
        <button type="button" onClick={() => void ask()} disabled={busy} className={`${className} disabled:opacity-50`}>
          {t("invoices.visit.make")}
        </button>
      )}
      {error && (
        <span role="alert" className="max-w-xs whitespace-normal text-xs text-red-700">
          {error}
        </span>
      )}
      <ConfirmDialog
        open={asking}
        title={t("invoices.visit.confirmTitle")}
        description={t("invoices.visit.confirmText")}
        confirmLabel={t("invoices.visit.make")}
        cancelLabel={t("common.cancel")}
        loading={busy}
        onCancel={() => setAsking(false)}
        onConfirm={() => void issue()}
      />
    </span>
  );
}
