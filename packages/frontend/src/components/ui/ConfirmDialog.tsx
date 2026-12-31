"use client";

import * as React from "react"
import { cn } from "@/lib/utils"
import { Button } from "./Button"
import { useTranslations } from "@/lib/use-translation"

export interface ConfirmDialogProps {
  open: boolean
  title: string
  description?: React.ReactNode
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  loading?: boolean
  /** Keeps the confirm button off until the dialog's own check passes (a typed name). */
  confirmDisabled?: boolean
  onCancel: () => void
  onConfirm: () => void
}

/**
 * P2A-receptionist-v2 M-2: drop-in replacement for `window.confirm()`.
 * Used by the billing page (and any future confirm flow) so we stop
 * blocking the main thread and match the rest of the design system.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = false,
  loading = false,
  confirmDisabled = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const t = useTranslations()
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className={cn(
          // Its own wrapping and alignment: opened from a table cell it took
          // the cell's (nowrap, right) and its text ran out of the box.
          "w-full max-w-md whitespace-normal rounded-lg border border-gray-200 bg-white p-6 text-left shadow-xl",
          "animate-in fade-in zoom-in-95",
        )}
      >
        <h2
          id="confirm-dialog-title"
          className="mb-2 text-base font-semibold text-gray-900"
        >
          {title}
        </h2>
        {description && (
          <div className="mb-5 text-sm text-gray-600">{description}</div>
        )}
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={onCancel}
            disabled={loading}
          >
            {cancelLabel ?? t("confirmDialog.cancel")}
          </Button>
          <Button
            size="sm"
            variant={destructive ? "destructive" : "default"}
            onClick={onConfirm}
            disabled={loading || confirmDisabled}
          >
            {confirmLabel ?? t("confirmDialog.confirm")}
          </Button>
        </div>
      </div>
    </div>
  );
}
