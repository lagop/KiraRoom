"use client";

import { useState } from "react";
import { parseEurosInput, type GiftCardSale } from "@/lib/pos-cart";
import { useTranslations } from "@/lib/use-translation";
import { useSalonMoney } from "@/lib/salon-money";
import { currencySymbol, formatMoneyShort } from "@/lib/money-format";

interface GiftCardSaleDialogProps {
  onAdd: (card: Omit<GiftCardSale, "key">) => void;
  onClose: () => void;
}

const MIN_CENTS = 100;
const MAX_CENTS = 1_000_000;

/**
 * "Vender tarjeta regalo": the amount, who it is for and a message. It goes
 * on the ticket as its own line (no VAT: it is taxed when it is spent) and
 * is issued when the sale is charged; with an email, the card is sent to it.
 */
export default function GiftCardSaleDialog({ onAdd, onClose }: GiftCardSaleDialogProps) {
  const t = useTranslations();
  const money = useSalonMoney();
  const [amount, setAmount] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const cents = parseEurosInput(amount);
  const amountProblem =
    amount.trim() === ""
      ? null
      : cents === null
        ? t("pos.gift_card_sale.amount_invalid")
        : cents < MIN_CENTS || cents > MAX_CENTS
          ? t("pos.gift_card_sale.amount_range", { min: formatMoneyShort(MIN_CENTS / 100, money), max: formatMoneyShort(MAX_CENTS / 100, money) })
          : null;
  const emailProblem = email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? t("pos.gift_card_sale.email_invalid") : null;
  const ready = cents !== null && !amountProblem && !emailProblem;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="gift-card-sale-title">
      <form
        className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || cents === null) return;
          onAdd({ amountCents: cents, recipientName: name, recipientEmail: email, message });
          onClose();
        }}
      >
        <h2 id="gift-card-sale-title" className="mb-1 text-lg font-semibold">
          {t("pos.gift_card_sale.title")}
        </h2>
        <p className="mb-4 text-sm text-gray-500">
          {t("pos.gift_card_sale.intro")}
        </p>
        <div className="space-y-3">
          <div>
            <label htmlFor="gc-amount" className="mb-1 block text-sm font-medium">
              {t("pos.gift_card_sale.amount_label", { currency: currencySymbol(money) })}
            </label>
            <input id="gc-amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full rounded border px-3 py-2" />
            {amountProblem && <p className="mt-1 text-xs text-red-700">{amountProblem}</p>}
          </div>
          <div>
            <label htmlFor="gc-name" className="mb-1 block text-sm font-medium">
              {t("pos.gift_card_sale.name_label")}
            </label>
            <input id="gc-name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded border px-3 py-2" />
          </div>
          <div>
            <label htmlFor="gc-email" className="mb-1 block text-sm font-medium">
              {t("pos.gift_card_sale.email_label")}
            </label>
            <input id="gc-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded border px-3 py-2" />
            <p className="mt-1 text-xs text-gray-500">{t("pos.gift_card_sale.email_hint")}</p>
            {emailProblem && <p className="mt-1 text-xs text-red-700">{emailProblem}</p>}
          </div>
          <div>
            <label htmlFor="gc-message" className="mb-1 block text-sm font-medium">
              {t("pos.gift_card_sale.message_label")}
            </label>
            <textarea id="gc-message" maxLength={500} rows={2} value={message} onChange={(e) => setMessage(e.target.value)} className="w-full rounded border px-3 py-2" />
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded border px-4 py-2 text-sm hover:bg-gray-50">
            {t("pos.gift_card_sale.cancel")}
          </button>
          <button type="submit" disabled={!ready} className="rounded bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700 disabled:bg-blue-300">
            {t("pos.gift_card_sale.add")}
          </button>
        </div>
      </form>
    </div>
  );
}
