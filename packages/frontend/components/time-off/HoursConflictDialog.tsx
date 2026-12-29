"use client";

import Link from "next/link";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { agendaLink, conflictLine, type TimeOffConflict } from "@/lib/time-off";
import { useTranslations } from "@/lib/use-translation";

/**
 * Before new hours, or a professional's last day, are saved: the appointments
 * already booked that they leave outside, as with time off. They are not
 * cancelled or moved.
 */
export function HoursConflictDialog({
  conflicts,
  lastDay = false,
  saving,
  onCancel,
  onConfirm,
}: {
  /** Null: nothing to ask. */
  conflicts: TimeOffConflict[] | null;
  /** They come after a professional's last day, not outside new hours. */
  lastDay?: boolean;
  saving?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations();
  const count = conflicts?.length ?? 0;
  return (
    <ConfirmDialog
      open={count > 0}
      title={
        lastDay
          ? count === 1
            ? t("timeOff.lastDay.titleOne")
            : t("timeOff.lastDay.titleMany", { count })
          : count === 1
            ? t("timeOff.hours.titleOne")
            : t("timeOff.hours.titleMany", { count })
      }
      description={
        count > 0 && (
          <div className="space-y-2">
            <ul className="max-h-60 space-y-1 overflow-y-auto">
              {conflicts!.map((c) => (
                <li key={c.id}>
                  <Link href={agendaLink(c.date, c.id)} target="_blank" className="underline underline-offset-2">
                    {conflictLine(c, t)}
                  </Link>
                </li>
              ))}
            </ul>
            <p>{lastDay ? t("timeOff.lastDay.hint") : t("timeOff.hours.hint")}</p>
          </div>
        )
      }
      confirmLabel={t("timeOff.manager.saveAnyway")}
      cancelLabel={t("common.cancel")}
      loading={saving}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
