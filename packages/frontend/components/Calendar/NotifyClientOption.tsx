"use client";

import { useTranslations } from "@/lib/use-translation";

/**
 * "Avisar a la clienta" when an appointment is passed to somebody else at
 * the same day and time. Ticked unless the salon unticks it. A new day or
 * time tells her anyway, with the new name in it.
 */
export function NotifyClientOption({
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
    <label className="flex items-start gap-2 text-sm text-gray-800" data-test="notify-client">
      <input
        type="checkbox"
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {t("appointments.notifyChange.label")}
        <span className="block text-xs text-gray-500">{t("appointments.notifyChange.hint")}</span>
      </span>
    </label>
  );
}
