import React from "react";
import { useTranslations } from "@/lib/use-translation";
import { useSalonMoney } from "@/lib/salon-money";
import {
  appointmentTotalCents,
  calculateTotalDuration,
  formatCents,
  formatEuros,
} from "../../appointment-drawer.utils";
import { AppointmentInvoiceButton } from "@/components/invoices/appointment-invoice-button";
import { depositStateKey } from "@/lib/online-booking-state";
import type { Appointment } from "../types";

/**
 * What the visit costs: each service, the add-ons, the total, and what has
 * been paid. Prices are in euros; the server's total, what is paid and the
 * deposit are in cents (see appointment-drawer.utils "Money").
 *
 * Viewing, the total is the server's (it adds up every service and add-on).
 * Editing, it is worked out from the form, as the server will once saved.
 */
export interface PaymentSummaryCardProps {
  appointment: Appointment;
  editMode: boolean;
  /** Editing a single-service appointment: the service picked in the form. */
  editedServicePrice?: number;
  currentAddons: Appointment["addons"];
  /** The owner or an admin: «Hacer factura» once it is done and charged. */
  canInvoice?: boolean;
}

export function PaymentSummaryCard({
  appointment,
  editMode,
  editedServicePrice,
  currentAddons,
  canInvoice = false,
}: PaymentSummaryCardProps) {
  const t = useTranslations();
  const money = useSalonMoney();
  const isMulti = !!appointment.services && appointment.services.length > 0;
  const addons = editMode ? currentAddons : appointment.addons;
  const addonsEuros = (addons ?? []).reduce(
    (sum, addon) => sum + (Number(addon.price) || 0) * (Number(addon.quantity) || 0),
    0,
  );
  const servicePrice =
    editMode && editedServicePrice !== undefined ? editedServicePrice : appointment.service.price;

  const editedTotalEuros =
    (isMulti
      ? appointment.services!.reduce((sum, s) => sum + (Number(s.service?.price) || 0), 0)
      : Number(servicePrice) || 0) + addonsEuros;
  const total = editMode ? formatEuros(editedTotalEuros, money) : formatCents(appointmentTotalCents(appointment), money);
  const paid = Number(appointment.amountPaid) || 0;
  const deposit = Number(appointment.depositAmount) || 0;
  const depositState = depositStateKey(appointment);
  // A salon whose prices are the base: the visit is charged base + tax, and
  // what is paid is money. Show that total, so "Pagado" is not above it.
  const catalogueCents = appointmentTotalCents(appointment);
  const chargeCents = Number(appointment.chargeTotal) || 0;
  const taxOnTop = !editMode && chargeCents > catalogueCents;
  const dueCents =
    typeof appointment.amountDue === "number"
      ? appointment.amountDue
      : Math.max(0, (taxOnTop ? chargeCents : catalogueCents) - paid);

  // Charged in full and part of it given back since: what is missing from
  // the total is the refund, not something still to be charged.
  const refundedPart = appointment.paymentStatus === "paid" && dueCents > 0;

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
      <h2 className="text-lg font-semibold text-gray-900 mb-4">{t("appointments.payment_summary")}</h2>
      <div className="space-y-3">
        {isMulti ? (
          appointment.services!.map((row, index) => (
            <div key={row.id || index} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-gray-600 min-w-0 truncate">
                {row.service?.name || t("appointments.service")}{" "}
                {row.isParallel && `(${t("appointments.parallel")})`}
              </span>
              <span className="font-medium text-gray-900 whitespace-nowrap">
                {formatEuros(row.service?.price, money)}
              </span>
            </div>
          ))
        ) : (
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="text-gray-600">{t("appointments.service")}</span>
            <span className="font-medium text-gray-900 whitespace-nowrap">{formatEuros(servicePrice, money)}</span>
          </div>
        )}
        {(addons ?? []).map((addon) => (
          <div key={addon.id} className="flex items-center justify-between gap-2 text-sm">
            <span className="text-gray-600 min-w-0 truncate">
              {addon.name} × {addon.quantity}
            </span>
            <span className="font-medium text-gray-900 whitespace-nowrap">
              {formatEuros((Number(addon.price) || 0) * (Number(addon.quantity) || 0), money)}
            </span>
          </div>
        ))}
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">{t("appointments.duration")}</span>
          <span className="font-medium text-gray-900">{calculateTotalDuration(appointment)} min</span>
        </div>
        <div className="border-t border-gray-200 pt-3">
          {taxOnTop && (
            <div className="flex items-center justify-between text-sm mb-2">
              <span className="text-gray-600">{t("appointments.price_before_tax")}</span>
              <span className="font-medium text-gray-900">{total}</span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="font-semibold text-gray-900">
              {taxOnTop ? t("appointments.total_with_tax") : t("appointments.total")}
            </span>
            <span className="text-xl font-bold text-gray-900">{taxOnTop ? formatCents(chargeCents, money) : total}</span>
          </div>
          {!editMode && paid > 0 && (
            <div className="flex items-center justify-between text-sm mt-2">
              <span className="text-gray-600">{t("appointments.amount_paid")}</span>
              <span className="font-medium text-green-700">{formatCents(paid, money)}</span>
            </div>
          )}
          {!editMode && paid > 0 && dueCents > 0 && (
            <div className="flex items-center justify-between text-sm mt-2">
              <span className="text-gray-600">
                {t(refundedPart ? "appointments.amount_refunded" : "appointments.amount_pending")}
              </span>
              <span className={`font-medium ${refundedPart ? "text-gray-700" : "text-amber-700"}`}>
                {formatCents(dueCents, money)}
              </span>
            </div>
          )}
          {canInvoice && !editMode && appointment.status === "completed" && paid > 0 && (dueCents === 0 || refundedPart) && (
            <div className="mt-3 flex justify-end">
              <AppointmentInvoiceButton appointmentId={appointment.id} eager />
            </div>
          )}
          {!editMode && appointment.depositRequired && deposit > 0 && (
            <div className="flex items-center justify-between text-sm mt-2">
              <span className="text-gray-600">{t("appointments.deposit")}</span>
              <span className="font-medium text-gray-900">
                {formatCents(deposit, money)}{" "}
                <span className={depositState === "deposit_paid" ? "text-green-700" : depositState === "deposit_pending" ? "text-amber-700" : "text-gray-600"}>
                  ({t(`appointments.${depositState}`)})
                </span>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
