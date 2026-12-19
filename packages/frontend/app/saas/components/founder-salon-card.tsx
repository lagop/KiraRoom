"use client";

import { useEffect, useState } from "react";
import { Award } from "lucide-react";
import apiClient, { ApiError } from "@/lib/api";
import { useTranslations } from "@/lib/use-translation";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/use-toast";
import { formatSubscriptionAmount } from "@/lib/billing-plan";

/**
 * On a salon's console page: the founder price of Pro. Given before the
 * salon chooses its plan; the server refuses it with a subscription running
 * or with no seats left, and audit-logs each change.
 */
export function FounderSalonCard({
  tenantId,
  name,
  founderPriceCents,
  onChange,
}: {
  tenantId: string;
  name: string;
  founderPriceCents: number | null;
  onChange: (founderPriceCents: number | null) => void;
}) {
  const t = useTranslations();
  const { toast } = useToast();
  const [seats, setSeats] = useState<{ taken: number; total: number; priceCents: number } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const founder = founderPriceCents !== null;

  useEffect(() => {
    apiClient.getFounderSeats().then(setSeats).catch(() => undefined);
  }, [founderPriceCents]);

  const price = formatSubscriptionAmount(founderPriceCents ?? seats?.priceCents ?? 0, null);
  const full = !!seats && seats.taken >= seats.total;

  const save = async () => {
    setSaving(true);
    try {
      const res = await apiClient.setSaasTenantFounder(tenantId, !founder);
      onChange(res.founderPriceCents);
      toast({ title: t(res.founderPriceCents !== null ? "saas.founder_salon.saved_on" : "saas.founder_salon.saved_off") });
      setConfirming(false);
    } catch (err) {
      const reason = err instanceof ApiError && err.status === 409 ? err.message : "";
      toast({ title: t("saas.founder_salon.failed"), description: reason || undefined, variant: "destructive" });
      setConfirming(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={`rounded-xl border p-4 text-sm ${
        founder ? "border-violet-200 bg-violet-50 text-violet-900" : "border-gray-200 bg-white text-gray-700"
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Award className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">{t("saas.founder_salon.title")}</p>
            <p>{founder ? t("saas.founder_salon.on", { price }) : t("saas.founder_salon.off")}</p>
            {seats && (
              <p className="mt-0.5 text-xs opacity-75">
                {t("saas.founder_salon.seats", { taken: seats.taken, total: seats.total })}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setConfirming(true)}
          disabled={!seats || (!founder && full)}
          className="inline-flex items-center justify-center rounded-lg border border-gray-200 bg-white px-4 py-2 text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50"
        >
          {t(founder ? "saas.founder_salon.unmark" : "saas.founder_salon.mark")}
        </button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={t(founder ? "saas.founder_salon.confirm_unmark" : "saas.founder_salon.confirm_mark")}
        description={t(founder ? "saas.founder_salon.confirm_unmark_body" : "saas.founder_salon.confirm_mark_body", { name, price })}
        confirmLabel={t(founder ? "saas.founder_salon.unmark" : "saas.founder_salon.mark")}
        cancelLabel={t("common.cancel")}
        loading={saving}
        onCancel={() => setConfirming(false)}
        onConfirm={save}
      />
    </div>
  );
}
