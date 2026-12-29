"use client";

import { useState } from "react";
import apiClient, { type CashSessionView } from "@/lib/api";
import { useTranslations } from "@/lib/use-translation";
import { useSalonMoney } from "@/lib/salon-money";
import { currencySymbol } from "@/lib/money-format";
import { parseEurosInput } from "@/lib/pos-cart";

/**
 * "Corregir el recuento": the owner notes what was really in the drawer at a
 * close counted wrong, and why. The close keeps the figures of the day; the
 * note goes under them with its date and author.
 */
export default function CashCorrectionForm({
  sessionId,
  onSaved,
}: {
  sessionId: string;
  onSaved: (session: CashSessionView) => void;
}) {
  const t = useTranslations();
  const money = useSalonMoney();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cents = parseEurosInput(amount);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cents === null || !note.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const session = await apiClient.correctCashSession(sessionId, { countedCashCents: cents, note: note.trim() });
      setOpen(false);
      setAmount("");
      setNote("");
      onSaved(session);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t("pos.cash_session.correction_failed"));
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-sm text-blue-700 underline">
        {t("pos.cash_session.correction_button")}
      </button>
    );
  }

  return (
    <form onSubmit={save} className="space-y-3 text-sm" data-test="cash-correction-form">
      <p className="text-gray-600">{t("pos.cash_session.correction_help")}</p>
      <label className="block">
        {t("pos.cash_session.correction_amount", { currency: currencySymbol(money) })}
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="mt-1 w-full rounded border px-3 py-2"
        />
      </label>
      <label className="block">
        {t("pos.cash_session.correction_note")}
        <textarea
          value={note}
          rows={2}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          className="mt-1 w-full rounded border px-3 py-2"
        />
      </label>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} disabled={saving} className="rounded border px-3 py-1.5">
          {t("pos.cash_session.cancel")}
        </button>
        <button
          type="submit"
          disabled={saving || cents === null || !note.trim()}
          className="rounded bg-blue-600 px-3 py-1.5 text-white disabled:opacity-50"
        >
          {t("pos.cash_session.correction_save")}
        </button>
      </div>
    </form>
  );
}
