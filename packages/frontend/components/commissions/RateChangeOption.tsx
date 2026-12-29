"use client";

import { useTranslations } from "@/lib/use-translation";

/**
 * Shown under a commission percentage once it is changed: from when it
 * counts, and the option to correct a mistake by applying it also to what is
 * not paid out yet (commission-rate-change.ts on the server).
 */
export function RateChangeOption({
  checked,
  onChange,
  disabled,
  pending,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** The percentage was not changed now, but there is work pending at an earlier one. */
  pending?: { count: number; rates: string };
}) {
  const t = useTranslations();
  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-gray-800" data-test="rate-change-option">
      <p>{pending ? t("commissions.rate_change.other_rates", pending) : t("commissions.rate_change.from_today")}</p>
      <label className="mt-2 flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>
          {t(pending ? "commissions.rate_change.catch_up" : "commissions.rate_change.also_pending")}
          <span className="block text-xs text-gray-600">
            {t(pending ? "commissions.rate_change.catch_up_hint" : "commissions.rate_change.also_pending_hint")}
          </span>
        </span>
      </label>
    </div>
  );
}
