"use client";

import { formatMoneyCents } from "@kira/shared";
import { useState, useEffect } from "react";
import apiClient from "@/lib/api";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale, useSalonMoney, useSalonZone } from "@/lib/salon-money";
import { visitorName, visitProfessionalNames, visitServiceNames, type VisitServices } from "@/lib/appointment-visitor";
import { dayInZone } from "@/lib/invoice-list";

interface Appointment {
  id: string;
  scheduledDate: string;
  scheduledTime: string;
  status: string;
  paymentStatus: string;
  totalAmount: number;
  /** What the visit costs at the till, tax included (the invoice total); cents. */
  chargeTotal?: number;
  amountPaid: number;
  /** What is still owed of chargeTotal (a deposit or earlier payment already counts); cents. */
  amountDue: number;
  depositRequired: boolean;
  depositAmount: number | null;
  depositPaid: boolean;
  /** Its services when it has several, each with who does it. */
  services?: VisitServices["services"];
  /** Who is coming, when an online booking was made for somebody else. */
  bookedForName?: string | null;
  client: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    phone?: string;
  };
  professional: {
    id: string;
    firstName: string;
    lastName: string;
  };
  service: {
    id: string;
    name: string;
    price: number;
    duration: number;
  };
  payments: Array<{
    id: string;
    amount: number;
    status: string;
    type: string;
    isDeposit: boolean;
    createdAt: string;
  }>;
}

interface AppointmentSelectorProps {
  onSelectAppointments: (appointments: Appointment[]) => void;
  onClose: () => void;
}

export default function AppointmentSelector({
  onSelectAppointments,
  onClose,
}: AppointmentSelectorProps) {
  const t = useTranslations();
  const money = useSalonMoney();
  const dateLocale = useSalonDateLocale();
  const timeZone = useSalonZone();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [dateFilter, setDateFilter] = useState<"all" | "today" | "tomorrow" | "week" | "last_week">("all");
  const [selectedAppointments, setSelectedAppointments] = useState<Appointment[]>([]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadAppointments();
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, dateFilter]);

  const loadAppointments = async () => {
    try {
      setLoading(true);
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

      let dateFrom: string | undefined;
      let dateTo: string | undefined;

      switch (dateFilter) {
        case "today":
          dateFrom = todayStart.toISOString();
          dateTo = todayEnd.toISOString();
          break;
        case "tomorrow":
          const tomorrowStart = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
          const tomorrowEnd = new Date(todayEnd.getTime() + 24 * 60 * 60 * 1000);
          dateFrom = tomorrowStart.toISOString();
          dateTo = tomorrowEnd.toISOString();
          break;
        case "week":
          dateFrom = todayStart.toISOString();
          const dayOfWeek = todayStart.getDay();
          const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
          const weekEndDate = new Date(todayStart.getFullYear(), todayStart.getMonth(), todayStart.getDate() + daysUntilSunday, 23, 59, 59, 999);
          dateTo = weekEndDate.toISOString();
          break;
        case "last_week":
          const lastWeekStart = new Date(todayStart.getTime() - 7 * 24 * 60 * 60 * 1000);
          const yesterdayEnd = new Date(todayStart.getTime() - 1);
          yesterdayEnd.setHours(23, 59, 59, 999);
          dateFrom = lastWeekStart.toISOString();
          dateTo = yesterdayEnd.toISOString();
          break;
        default:
          // "all" - no date filtering
          break;
      }

      const data = await apiClient.getAppointments({
        searchQuery: searchQuery || undefined,
        startDate: dateFrom,
        endDate: dateTo,
        // «Todas» brought a year of paid visits only to drop them below.
        unpaid: "true",
      });

      // Filter appointments that need payment. Cancelled and no-show visits
      // are not charged (the server refuses them with a 409).
      const pendingPayment = (data as any[]).filter(
        (apt) =>
          apt.paymentStatus !== "paid" &&
          apt.status !== "cancelled" &&
          apt.status !== "no_show"
      );

      setAppointments(pendingPayment);
    } catch (error) {
      console.error("Failed to load appointments:", error);
    } finally {
      setLoading(false);
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString(dateLocale, {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  };

  const formatTime = (timeString: string) => {
    return timeString;
  };

  const getPaymentStatusBadge = (appointment: Appointment) => {
    const isPaid = appointment.paymentStatus === "paid";
    const hasDeposit = appointment.depositPaid;
    const hasRemaining = appointment.amountDue > 0;

    if (isPaid) {
      return (
        <span className="px-2 py-1 text-xs font-semibold rounded-full bg-green-100 text-green-800">
          {t("payments.status_paid")}
        </span>
      );
    }

    if (hasDeposit && hasRemaining) {
      return (
        <span className="px-2 py-1 text-xs font-semibold rounded-full bg-yellow-100 text-yellow-800">
          {t("pos.partial")} - {formatCurrency(appointment.amountDue)} {t("pos.remaining")}
        </span>
      );
    }

    if (appointment.depositRequired && !appointment.depositPaid) {
      return (
        <span className="px-2 py-1 text-xs font-semibold rounded-full bg-yellow-100 text-yellow-800">
          {t("pos.deposit_required")} - {formatCurrency(appointment.depositAmount || 0)}
        </span>
      );
    }

    return (
      <span className="px-2 py-1 text-xs font-semibold rounded-full bg-red-100 text-red-800">
        {t("payments.status_pending")}
      </span>
    );
  };

  // Cents from the API, shown as euros the Spanish way.
  const formatCurrency = (amount: number) => formatMoneyCents(amount, money);
  const totalOf = (a: Appointment) => a.chargeTotal ?? a.totalAmount;
  const dueOf = (a: Appointment) => a.amountDue ?? totalOf(a);

  const toggleSelection = (appointment: Appointment) => {
    setSelectedAppointments((prev) => {
      const exists = prev.find((a) => a.id === appointment.id);
      if (exists) {
        return prev.filter((a) => a.id !== appointment.id);
      }
      return [...prev, appointment];
    });
  };

  const handleConfirm = () => {
    if (selectedAppointments.length > 0) {
      onSelectAppointments(selectedAppointments);
      onClose();
    }
  };

  // Easy to tick by mistake in a long list, and both can be right: said, not stopped.
  const today = dayInZone(Date.now(), timeZone);
  const later = selectedAppointments.filter((a) => a.scheduledDate.slice(0, 10) > today);
  const people = new Set(selectedAppointments.map((a) => a.client.id));

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-4xl h-[600px] flex flex-col overflow-hidden">
        <div className="p-4 border-b flex justify-between items-center">
          <h2 className="text-lg font-semibold">{t("pos.select_appointment")}</h2>
          <button
            onClick={onClose}
            className="text-gray-500 hover:text-gray-700"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-4 border-b">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                {t("pos.search")}
              </label>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("pos.search_by_client")}
                className="w-full px-3 py-2 border rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                {t("pos.date_filter")}
              </label>
              <select
                value={dateFilter}
                onChange={(e: any) => setDateFilter(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg"
              >
                <option value="all">{t("pos.all_dates")}</option>
                <option value="today">{t("pos.today")}</option>
                <option value="tomorrow">{t("pos.tomorrow")}</option>
                <option value="week">{t("pos.this_week")}</option>
                <option value="last_week">{t("pos.last_week")}</option>
              </select>
            </div>
          </div>
        </div>

         <div className="overflow-y-auto flex-1 p-4">
          {loading ? (
            <div className="text-center py-8 text-gray-500">{t("pos.loading")}</div>
          ) : appointments.length === 0 ? (
            <div className="text-center py-8 text-gray-500">{t("pos.no_appointments_found")}</div>
          ) : (
             <div className="space-y-3">
               {appointments.map((appointment) => {
                 const isSelected = selectedAppointments.some((a) => a.id === appointment.id);
                 return (
                   <div
                     key={appointment.id}
                     onClick={() => toggleSelection(appointment)}
                     className={`p-4 border rounded-lg cursor-pointer transition-colors ${
                       isSelected
                         ? "border-blue-500 bg-blue-50 ring-1 ring-blue-300"
                         : "hover:border-blue-300 hover:bg-gray-50"
                     }`}
                   >
                     <div className="flex items-start gap-3">
                       <div className="pt-0.5">
                         <input
                           type="checkbox"
                           checked={isSelected}
                           onChange={() => toggleSelection(appointment)}
                           onClick={(e) => e.stopPropagation()}
                           className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500 cursor-pointer"
                         />
                       </div>
                       <div className="flex-1 min-w-0">
                         <div className="flex justify-between items-start mb-2">
                           <div>
                             <div className="font-medium">
                               {visitorName(appointment)}
                             </div>
                             <div className="text-sm text-gray-500">
                               {visitServiceNames(appointment)}
                             </div>
                           </div>
                           {getPaymentStatusBadge(appointment)}
                         </div>
                         <div className="grid grid-cols-3 gap-2 text-sm text-gray-600">
                           <div>
                             <span className="font-medium">{t("pos.date")}:</span>{" "}
                             {formatDate(appointment.scheduledDate)}
                           </div>
                           <div>
                             <span className="font-medium">{t("pos.time")}:</span>{" "}
                             {formatTime(appointment.scheduledTime)}
                           </div>
                           <div>
                             <span className="font-medium">{t("pos.professional")}:</span>{" "}
                             {visitProfessionalNames(appointment)}
                           </div>
                         </div>
                         <div className="mt-2 flex justify-between items-center">
                           <div className="text-sm">
                             <span className="font-medium">{t("pos.total")}:</span>{" "}
                             {formatCurrency(totalOf(appointment))}
                           </div>
                           {dueOf(appointment) !== totalOf(appointment) && (
                             <div className="text-sm font-semibold text-gray-900">
                               {t("pos.amount_due")}: {formatCurrency(dueOf(appointment))}
                             </div>
                           )}
                         </div>
                         {appointment.depositPaid && (
                           <div className="text-sm text-green-600 mt-1">
                             <span className="font-medium">{t("pos.deposit_paid")}:</span>{" "}
                             {formatCurrency(appointment.depositAmount || 0)}
                           </div>
                         )}
                       </div>
                     </div>
                   </div>
                 );
               })}
             </div>
          )}
        </div>

        <div className="p-4 border-t">
          {selectedAppointments.length > 0 && (
            <div className="mb-3 p-2 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">
              {selectedAppointments.length} {selectedAppointments.length === 1 ? t("pos.appointment_selected").toLowerCase() : t("pos.appointments_selected")} —{" "}
              {formatCurrency(selectedAppointments.reduce((sum, a) => sum + dueOf(a), 0))} {t("pos.amount_due").toLowerCase()}
            </div>
          )}
          {(later.length > 0 || people.size > 1) && (
            <div role="status" className="mb-3 space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">
              {later.map((a) => (
                <p key={a.id}>{t("pos.future_visit_warning", { name: visitorName(a), date: formatDate(a.scheduledDate) })}</p>
              ))}
              {people.size > 1 && (
                <p>
                  {t("pos.several_clients_warning", {
                    names: [...new Set(selectedAppointments.map((a) => visitorName(a)))].join(", "),
                  })}
                </p>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 border rounded-lg hover:bg-gray-100"
            >
              {t("pos.cancel")}
            </button>
            <button
              onClick={handleConfirm}
              disabled={selectedAppointments.length === 0}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              {t("pos.select")} {selectedAppointments.length > 0 && `(${selectedAppointments.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
