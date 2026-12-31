"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useTranslations } from "@/lib/use-translation";
import { useExternalInvoicing } from "@/lib/use-external-invoicing";
import { useSalonDateLocale, useSalonMoney, useSalonZone } from "@/lib/salon-money";
import type { AskedStatus, OnlinePaymentChoice } from "./appointment-drawer.utils";
import { euros } from "@/lib/booking-payment";
import apiClient from "@/lib/api";

/**
 * Asks before the status changes that cannot be taken back lightly:
 * cancelling (with an optional reason, which goes in the notice and the
 * appointment's history), marking a no-show, and completing (final, and
 * the salon's automatic invoice is issued from it).
 */
export function StatusChangeDialog({
  to,
  loading,
  portal = true,
  paidOnlineCents = 0,
  startsAt = null,
  onCancel,
  onConfirm,
}: {
  /** Which change is being asked about; null renders nothing. */
  to: AskedStatus | null;
  loading?: boolean;
  /**
   * Render over the whole page (default). Inside the drawer, which is a modal
   * Radix dialog, it must render in place: the drawer blocks pointer events
   * and focus outside itself.
   */
  portal?: boolean;
  /** What the client paid online and the salon holds (cents): cancelling gives it back unless the salon keeps it; a no-show, the other way round. */
  paidOnlineCents?: number;
  /** When the appointment begins: completing it earlier says so (it cannot be undone). */
  startsAt?: Date | null;
  onCancel: () => void;
  onConfirm: (reason?: string, opts?: OnlinePaymentChoice) => void;
}) {
  const t = useTranslations();
  const money = useSalonMoney();
  const dateLocale = useSalonDateLocale();
  const timeZone = useSalonZone();
  // A salon that invoices with another system gets no invoice from here.
  const completeNotice = useExternalInvoicing() ? "appointments.complete_notice_external" : "appointments.complete_notice";
  const [reason, setReason] = useState("");
  const [keepPayment, setKeepPayment] = useState(false);
  const [refundNoShow, setRefundNoShow] = useState(false);
  useEffect(() => {
    if (to) {
      setReason("");
      setKeepPayment(false);
      setRefundNoShow(false);
    }
  }, [to]);

  // Whether a freed slot is offered by itself: said only when it is so.
  const [autoNotify, setAutoNotify] = useState<boolean | null>(null);
  useEffect(() => {
    if (to !== "cancelled") return;
    let stale = false;
    apiClient
      .getWaitListSettings()
      .then((s) => !stale && setAutoNotify(!!s?.autoNotify))
      .catch(() => !stale && setAutoNotify(null));
    return () => {
      stale = true;
    };
  }, [to]);

  if (!to || typeof document === "undefined") return null;

  const dialog =
    to === "cancelled" ? (
      <ConfirmDialog
        open
        title={t("appointments.cancel_appointment_confirm")}
        description={
          <div className="space-y-3">
            <p>
              {t("appointments.cancel_notice")}
              {autoNotify !== null && ` ${t(autoNotify ? "appointments.cancel_notice_wait_list" : "appointments.cancel_notice_wait_list_manual")}`}
            </p>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-700">
                {t("appointments.cancel_reason")}
              </span>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={1000}
                rows={3}
                autoFocus
                placeholder={t("appointments.cancel_reason_placeholder")}
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </label>
            {paidOnlineCents > 0 && (
              <div data-test="cancel-online-payment" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <p>
                  {t("appointments.onlinePayment.paidOnline", { amount: euros(paidOnlineCents, money) })}{" "}
                  {keepPayment
                    ? t("appointments.onlinePayment.keep")
                    : t("appointments.onlinePayment.refund")}
                </p>
                <label className="mt-2 flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={keepPayment}
                    onChange={(e) => setKeepPayment(e.target.checked)}
                  />
                  <span>{t("appointments.onlinePayment.keepLabel")}</span>
                </label>
              </div>
            )}
          </div>
        }
        confirmLabel={t("appointments.cancel_appointment")}
        cancelLabel={t("appointments.keep_appointment")}
        destructive
        loading={loading}
        onCancel={onCancel}
        onConfirm={() => onConfirm(reason, paidOnlineCents > 0 && keepPayment ? { keepOnlinePayment: true } : undefined)}
      />
    ) : to === "completed" ? (
      <ConfirmDialog
        open
        title={t("appointments.complete_confirm")}
        description={
          startsAt && startsAt.getTime() > Date.now() ? (
            <div className="space-y-3">
              <p data-test="complete-early" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                {t("appointments.complete_early", {
                  when: startsAt.toLocaleString(dateLocale, {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone,
                  }),
                })}
              </p>
              <p>{t(completeNotice)}</p>
            </div>
          ) : (
            t(completeNotice)
          )
        }
        confirmLabel={t("appointments.mark_completed")}
        cancelLabel={t("appointments.not_yet")}
        loading={loading}
        onCancel={onCancel}
        onConfirm={() => onConfirm()}
      />
    ) : (
      <ConfirmDialog
        open
        title={t("appointments.no_show_confirm")}
        description={
          paidOnlineCents > 0 ? (
            <div className="space-y-3">
              <p>{t("appointments.no_show_notice")}</p>
              <fieldset data-test="no-show-online-payment" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <legend className="sr-only">{t("appointments.onlinePayment.noShowQuestion")}</legend>
                <p>{t("appointments.onlinePayment.paidOnline", { amount: euros(paidOnlineCents, money) })}</p>
                <label className="mt-2 flex items-start gap-2">
                  <input
                    type="radio"
                    name="no-show-online-payment"
                    className="mt-0.5"
                    checked={!refundNoShow}
                    onChange={() => setRefundNoShow(false)}
                  />
                  <span>{t("appointments.onlinePayment.noShowKeep")}</span>
                </label>
                <label className="mt-2 flex items-start gap-2">
                  <input
                    type="radio"
                    name="no-show-online-payment"
                    className="mt-0.5"
                    checked={refundNoShow}
                    onChange={() => setRefundNoShow(true)}
                  />
                  <span>{t("appointments.onlinePayment.noShowRefund")}</span>
                </label>
              </fieldset>
            </div>
          ) : (
            t("appointments.no_show_notice")
          )
        }
        confirmLabel={t("appointments.no_show")}
        cancelLabel={t("appointments.keep_appointment")}
        loading={loading}
        onCancel={onCancel}
        onConfirm={() => onConfirm(undefined, paidOnlineCents > 0 && refundNoShow ? { refundOnlinePayment: true } : undefined)}
      />
    );

  return portal ? createPortal(dialog, document.body) : dialog;
}
