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
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTranslations();
  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-gray-800" data-test="rate-change-option">
      <p>{t("commissions.rate_change.from_today")}</p>
      <label className="mt-2 flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>
          {t("commissions.rate_change.also_pending")}
          <span className="block text-xs text-gray-600">{t("commissions.rate_change.also_pending_hint")}</span>
        </span>
      </label>
    </div>
  );
}
