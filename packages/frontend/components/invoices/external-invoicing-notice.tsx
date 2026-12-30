"use client";

import Link from "next/link";
import { Info } from "lucide-react";
import { useExternalInvoicing } from "@/lib/use-external-invoicing";
import { useTranslations } from "@/lib/use-translation";

/** On Facturas and Nueva factura, for a salon that invoices with another system: why there is nothing to issue here. */
export function ExternalInvoicingNotice() {
  const t = useTranslations();
  if (!useExternalInvoicing()) return null;
  return (
    <div
      data-test="external-invoicing-notice"
      className="flex items-start gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-800"
    >
      <Info className="mt-0.5 h-5 w-5 shrink-0 text-gray-500" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-medium">{t("invoices.external.title")}</p>
        <p>{t("invoices.external.body")}</p>
        <Link href="/dashboard/settings/fiscal#quien-factura" className="font-medium underline hover:no-underline">
          {t("invoices.external.link")}
        </Link>
      </div>
    </div>
  );
}
