"use client";

import { useState } from "react";
import apiClient from "@/lib/api";
import { useTranslations } from "@/lib/use-translation";
import { useSalonMoney } from "@/lib/salon-money";
import { currencySymbol } from "@/lib/money-format";
import {
  addTenderRow,
  changeCents,
  euros,
  eurosInput,
  refillRows,
  remainingCents,
  tendersOfRows,
  type TenderMethod,
  type TenderRow,
} from "@/lib/pos-cart";

const METHODS: TenderMethod[] = ["cash", "card", "bizum", "bank_transfer", "gift_card"];

/** The catalogue key of each payment method's name (the till's buttons and lists). */
export const TENDER_LABEL_KEYS: Record<TenderMethod, string> = {
  cash: "pos.tender.method_cash",
  card: "pos.tender.method_card",
  bizum: "pos.tender.method_bizum",
  bank_transfer: "pos.tender.method_bank_transfer",
  gift_card: "pos.tender.method_gift_card",
  wallet: "pos.tender.method_wallet",
};

interface TenderPanelProps {
  /** What is due, money cents (the server's quote). */
  dueCents: number;
  rows: TenderRow[];
  onChange: (rows: TenderRow[]) => void;
  /** A client is chosen: her wallet can pay. */
  canUseWallet?: boolean;
  disabled?: boolean;
}

/**
 * How the client pays: one method (cash with "Entregado" and "Cambio"),
 * or several (the last one takes what is left). A gift card is paid with
 * its code; its balance can be checked first.
 */
export default function TenderPanel({ dueCents, rows, onChange, canUseWallet, disabled }: TenderPanelProps) {
  const t = useTranslations();
  const money = useSalonMoney();
  const [checking, setChecking] = useState<number | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const methods = canUseWallet ? [...METHODS, "wallet" as TenderMethod] : METHODS;
  const tenders = tendersOfRows(rows, dueCents);
  const valid = tenders.every((tender) => tender.amount >= 0);
  const change = valid ? changeCents(tenders, dueCents) : 0;
  const missing = valid ? remainingCents(tenders, dueCents) : 0;
  const single = rows.length === 1;

  const setRow = (index: number, patch: Partial<TenderRow>) => {
    const next = rows.map((r, i) => (i === index ? { ...r, ...patch } : r));
    onChange("amountText" in patch ? refillRows(next, dueCents, index) : next);
  };

  const checkBalance = async (index: number) => {
    const code = rows[index].giftCardCode?.trim();
    if (!code) return;
    setChecking(index);
    setCardError(null);
    try {
      const card = await apiClient.lookupGiftCard(code);
      const balance = Number(card?.currentBalance ?? 0);
      if (card?.status && card.status !== "active") {
        setCardError(t("pos.tender.card_unusable"));
        setRow(index, { balanceCents: balance });
        return;
      }
      const others = tendersOfRows(rows, dueCents).reduce((s, tender, i) => (i === index ? s : s + Math.max(0, tender.amount)), 0);
      const take = Math.max(0, Math.min(balance, dueCents - others));
      const next = rows.map((r, i) => (i === index ? { ...r, balanceCents: balance, amountText: eurosInput(take) } : r));
      // What the card does not cover goes to another method.
      if (take < dueCents - others && next.length === 1) onChange(addTenderRow(next, dueCents));
      else onChange(refillRows(next, dueCents, index));
    } catch (err) {
      setCardError(err instanceof Error ? err.message : t("pos.tender.card_not_found"));
    } finally {
      setChecking(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="text-sm font-medium text-gray-700">{t("pos.tender.method_label")}</div>
      {single && (
        <div className="grid grid-cols-3 gap-2" role="group" aria-label={t("pos.tender.method_label")}>
          {methods.map((m) => (
            <button
              key={m}
              type="button"
              disabled={disabled}
              aria-pressed={rows[0].method === m}
              onClick={() => onChange([{ method: m, amountText: "" }])}
              className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                rows[0].method === m ? "bg-blue-600 text-white ring-2 ring-blue-300" : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              {t(TENDER_LABEL_KEYS[m])}
            </button>
          ))}
        </div>
      )}

      {rows.map((row, index) => (
        <div key={index} className={single ? "" : "rounded-lg border p-2"}>
          {!single && (
            <div className="flex items-center gap-2">
              <select
                aria-label={t("pos.tender.method_label")}
                value={row.method}
                disabled={disabled}
                onChange={(e) => setRow(index, { method: e.target.value as TenderMethod, giftCardCode: undefined, balanceCents: undefined })}
                className="flex-1 rounded border px-2 py-1 text-sm"
              >
                {methods.map((m) => (
                  <option key={m} value={m}>
                    {t(TENDER_LABEL_KEYS[m])}
                  </option>
                ))}
              </select>
              <input
                aria-label={t("pos.tender.amount_in", { method: t(TENDER_LABEL_KEYS[row.method]) })}
                inputMode="decimal"
                value={row.amountText}
                disabled={disabled}
                onChange={(e) => setRow(index, { amountText: e.target.value })}
                className="w-24 rounded border px-2 py-1 text-right text-sm"
              />
              <span className="text-sm text-gray-500">{currencySymbol(money)}</span>
              <button
                type="button"
                aria-label={t("pos.tender.remove_row")}
                disabled={disabled}
                onClick={() => {
                  const next = rows.filter((_, i) => i !== index);
                  onChange(next.length === 1 ? [{ ...next[0], amountText: "" }] : refillRows(next, dueCents, -1));
                }}
                className="px-1 text-red-600"
              >
                ×
              </button>
            </div>
          )}

          {single && row.method === "cash" && (
            <div className="mt-2 flex items-center gap-2">
              <label htmlFor="pos-cash-given" className="text-sm text-gray-700">
                {t("pos.tender.cash_given")}
              </label>
              <input
                id="pos-cash-given"
                inputMode="decimal"
                placeholder={eurosInput(dueCents)}
                value={row.amountText}
                disabled={disabled}
                onChange={(e) => onChange([{ ...row, amountText: e.target.value }])}
                className="w-28 rounded border px-2 py-1 text-right"
              />
              <span className="text-sm text-gray-500">{currencySymbol(money)}</span>
            </div>
          )}

          {row.method === "gift_card" && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                aria-label={t("pos.tender.card_code_aria")}
                placeholder={t("pos.tender.card_code_placeholder")}
                value={row.giftCardCode ?? ""}
                disabled={disabled}
                onChange={(e) => setRow(index, { giftCardCode: e.target.value, balanceCents: undefined })}
                className="flex-1 min-w-[10rem] rounded border px-2 py-1 text-sm uppercase"
              />
              <button
                type="button"
                disabled={disabled || checking === index || !row.giftCardCode?.trim()}
                onClick={() => void checkBalance(index)}
                className="rounded border px-2 py-1 text-sm text-blue-700 hover:bg-blue-50 disabled:opacity-50"
              >
                {checking === index ? t("pos.tender.checking") : t("pos.tender.check_balance")}
              </button>
              {typeof row.balanceCents === "number" && (
                <span className="text-xs text-gray-600">{t("pos.tender.balance")} {euros(row.balanceCents, money)}</span>
              )}
            </div>
          )}
        </div>
      ))}
      {cardError && (
        <div role="alert" className="text-xs text-red-700">
          {cardError}
        </div>
      )}

      <div className="flex items-center justify-between text-sm">
        <button
          type="button"
          disabled={disabled || dueCents === 0}
          onClick={() => onChange(addTenderRow(rows, dueCents))}
          className="text-blue-700 hover:underline disabled:opacity-50"
        >
          {t("pos.tender.add_method")}
        </button>
        {valid && missing > 0 && <span className="font-semibold text-amber-700">{t("pos.tender.missing")} {euros(missing, money)}</span>}
        {valid && missing === 0 && change > 0 && (
          <span className="text-base font-bold text-green-700">{t("pos.tender.change")} {euros(change, money)}</span>
        )}
      </div>
    </div>
  );
}
