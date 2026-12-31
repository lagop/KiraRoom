import React, { useState, useEffect, useRef, useMemo } from "react";
import { format } from "date-fns";
import { X, Search, CheckCircle, Loader2, Zap, Euro, Percent } from "lucide-react";
import { SlotClickData } from "./TimeSlot";
import { Professional } from "./types";
import apiClient from "../../lib/api";
import { mayConfirmOutsideHours } from "./drag-move";
import { getCurrentUser } from "../../lib/utils";
import { useToast } from "@/components/ui/use-toast";
import { useTranslations } from "@/lib/use-translation";
import { useSalonMoney } from "@/lib/salon-money";
import { currencySymbol } from "@/lib/money-format";
import {
  eurosToCents,
  parseRate,
  salonTermsInvalid,
} from "../../app/dashboard/appointments/components/appointment-drawer.utils";
import { ConfirmDialog } from "@/src/components/ui/ConfirmDialog";
import { LocationSelect } from "./LocationSelect";
import { useBookingLocations } from "@/lib/use-booking-locations";
import {
  hasLocations,
  locationForNewBooking,
  locationsOfProfessional,
  mainLocationOf,
  worksAt,
} from "@/lib/panel-booking-locations";

interface ClientOption {
  id: string;
  name: string;
  email?: string;
  phone?: string;
}

interface ServiceOption {
  id: string;
  name: string;
  duration: number;
  price: number;
}

interface NewAppointmentPopoverProps {
  slot: SlotClickData;
  professionals: Professional[];
  /** The agenda's location filter (multi-local): the new appointment goes there. */
  locationId?: string;
  onClose: () => void;
  onSuccess: () => void;
}

export const NewAppointmentPopover: React.FC<NewAppointmentPopoverProps> = ({
  slot,
  professionals,
  locationId: agendaLocationId,
  onClose,
  onSuccess,
}) => {
  const { toast } = useToast();
  const t = useTranslations();
  const money = useSalonMoney();
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [clientId, setClientId] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [clientSearch, setClientSearch] = useState("");
  const [showClientSuggestions, setShowClientSuggestions] = useState(false);
  const [notes, setNotes] = useState("");
  const [depositRequired, setDepositRequired] = useState(false);
  // Euros as typed; the server stores cents.
  const [depositAmount, setDepositAmount] = useState("");
  // Empty: the professional's usual rate; "0" is a real 0 %.
  const [commissionRate, setCommissionRate] = useState("");
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  // The server's reason when the slot is in the past or outside the hours:
  // an owner or manager may confirm it (see the appointment drawer).
  const [outsideHoursReason, setOutsideHoursReason] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const clientSearchRef = useRef<HTMLDivElement>(null);

  const professional = professionals.find((p) => p.id === slot.professionalId);

  // Multi-local: the agenda's location when they work there, else their
  // main one; a picker when they work at several.
  const bookingLocations = useBookingLocations();
  const theirLocations = locationsOfProfessional(bookingLocations, slot.professionalId).locationIds;
  const [locationChoice, setLocationChoice] = useState<string | null>(null);
  const locationId =
    locationChoice ??
    (agendaLocationId && worksAt(bookingLocations, slot.professionalId, agendaLocationId)
      ? agendaLocationId
      : mainLocationOf(bookingLocations, slot.professionalId) ?? "");

  const filteredClients = useMemo(() => {
    if (!clientSearch) return [];
    const q = clientSearch.toLowerCase();
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.email && c.email.toLowerCase().includes(q)) ||
        (c.phone && c.phone.includes(q))
    );
  }, [clientSearch, clients]);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setFetching(true);
        const [clientsData, servicesData] = await Promise.all([
          apiClient.getClients(),
          apiClient.getServices(),
        ]);

        const mappedClients = (clientsData as any[]).map((c: any) => ({
          id: c.id,
          name: `${c.firstName} ${c.lastName}`,
          email: c.email,
          phone: c.phone,
        }));
        setClients(mappedClients);

        const rawServices = (servicesData as any).data || servicesData;
        // A deactivated service is off the menu (the server refuses it too).
        const mappedServices = (rawServices as any[]).filter((s: any) => s.isActive !== false).map((s: any) => ({
          id: s.id,
          name: s.name,
          duration: s.duration,
          price: s.price,
        }));
        setServices(mappedServices);
      } catch (err) {
        console.error("Error fetching data for popover:", err);
      } finally {
        setFetching(false);
      }
    };
    fetchData();
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      // «¿Crear la cita fuera de horario?» is drawn outside the popover: the
      // press on its button closed the popover, and the booking was never sent.
      if (outsideHoursReason !== null) return;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [onClose, outsideHoursReason]);

  const handleClientSelect = (client: ClientOption) => {
    setClientId(client.id);
    setClientSearch(client.name);
    setShowClientSuggestions(false);
  };

  const handleSubmit = async (allowOutsideHours = false) => {
    if (!clientId || !serviceId) return;
    if (salonTermsInvalid({ commission: commissionRate, depositRequired, deposit: depositAmount })) {
      toast({ title: t("appointments.drawer.invalidTerms"), variant: "destructive" });
      return;
    }

    setLoading(true);
    try {
      const dateStr = format(slot.date, "yyyy-MM-dd");
      const timeStr = `${slot.hour.toString().padStart(2, "0")}:${slot.minute.toString().padStart(2, "0")}`;

      const appointmentData = {
        clientId,
        serviceId,
        professionalId: slot.professionalId,
        scheduledDate: dateStr,
        scheduledTime: timeStr,
        notes: notes || undefined,
        depositRequired: depositRequired,
        // In cents, as stored: it went in euros.
        depositAmount: depositRequired ? Math.max(0, eurosToCents(depositAmount)) : undefined,
        // 0 % is a rate; empty leaves the professional's.
        commissionRate: parseRate(commissionRate) ?? undefined,
        ...(allowOutsideHours ? { allowOutsideHours: true } : {}),
        locationId: locationForNewBooking(bookingLocations, locationId),
      };

      // See appointment-drawer.tsx: every dashboard role books as staff.
      await apiClient.createAppointmentByStaff(appointmentData);

      setOutsideHoursReason(null);
      onSuccess();
    } catch (err) {
      // It used to fail silently: the popover stayed open with no word why.
      console.error("Error creating appointment:", err);
      if (!allowOutsideHours && mayConfirmOutsideHours(err, getCurrentUser()?.role)) {
        setOutsideHoursReason((err as Error).message);
        return;
      }
      setOutsideHoursReason(null);
      toast({
        title: t("appointments.calendarView.createFailed"),
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  // At the top of what is visible of the calendar, not level with the slot:
  // the grid scrolls inside the calendar, and a slot low in the day put the
  // popover below the box.
  return (
    <div className="absolute inset-0 z-30 pointer-events-none">
      <div
        ref={popoverRef}
        className="absolute top-2 left-1/2 -translate-x-1/2 w-80 max-w-[calc(100%-1rem)] max-h-[calc(100%-1rem)] overflow-y-auto bg-background border border-border rounded-lg shadow-xl p-4 pointer-events-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-semibold text-sm">{t("appointments.calendarView.newTitle")}</h3>
          <button
            onClick={onClose}
            aria-label={t("appointments.calendarView.close")}
            className="text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {fetching ? (
          <div className="flex items-center justify-center py-4">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            <div className="text-xs text-muted-foreground mb-3">
              {professional?.name} • {slot.hour.toString().padStart(2, "0")}:
              {slot.minute.toString().padStart(2, "0")}
            </div>

            <div className="space-y-3">
              {hasLocations(bookingLocations) && theirLocations.length > 1 && (
                <div>
                  <label className="block text-xs font-medium mb-1">{t("appointments.locations.label")}</label>
                  <LocationSelect
                    data={bookingLocations}
                    value={locationId}
                    only={theirLocations}
                    label={t("appointments.locations.label")}
                    onChange={setLocationChoice}
                    className="w-full px-3 py-1.5 text-sm border border-border rounded-md focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-background"
                  />
                </div>
              )}
              <div ref={clientSearchRef}>
                <label className="block text-xs font-medium mb-1">{t("appointments.client")}</label>
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <input
                    type="text"
                    value={clientSearch}
                    onChange={(e) => {
                      setClientSearch(e.target.value);
                      setShowClientSuggestions(true);
                      if (!e.target.value) {
                        setClientId("");
                      }
                    }}
                    onFocus={() => setShowClientSuggestions(true)}
                    className="w-full pl-8 pr-3 py-1.5 text-sm border border-border rounded-md focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-background"
                    placeholder={t("appointments.calendarView.searchClient")}
                  />
                </div>
                {showClientSuggestions && clientSearch && (
                  <div className="absolute z-40 w-72 mt-1 bg-background border border-border rounded-md shadow-lg max-h-48 overflow-y-auto">
                    {filteredClients.length === 0 ? (
                      <div className="px-3 py-2 text-muted-foreground text-xs">
                        {t("appointments.no_clients_found")}
                      </div>
                    ) : (
                      filteredClients.map((client) => (
                        <button
                          key={client.id}
                          type="button"
                          onClick={() => handleClientSelect(client)}
                          className={`w-full px-3 py-2 text-left hover:bg-accent transition-colors text-sm ${
                            clientId === client.id ? "bg-accent" : ""
                          }`}
                        >
                          <div className="font-medium">{client.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {client.email && <span>{client.email}</span>}
                            {client.email && client.phone && <span> • </span>}
                            {client.phone && <span>{client.phone}</span>}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
                {clientId && (
                  <div className="mt-1 flex items-center text-xs text-green-600">
                    <CheckCircle className="w-3 h-3 mr-1" />
                    {t("appointments.client_selected")}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">{t("appointments.service")}</label>
                <select
                  value={serviceId}
                  onChange={(e) => setServiceId(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-border rounded-md focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-background"
                >
                  <option value="">{t("appointments.calendarView.selectService")}</option>
                  {services.map((service) => (
                    <option key={service.id} value={service.id}>
                      {t("appointments.calendarView.serviceOption", { name: service.name, minutes: service.duration })}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  onClick={() => handleSubmit()}
                  disabled={!clientId || !serviceId || loading}
                  className="flex-1 px-3 py-1.5 text-sm font-medium bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1.5"
                >
                  {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {t("appointments.calendarView.create")}
                </button>
                <button
                  onClick={onClose}
                  className="px-3 py-1.5 text-sm border border-border rounded-md hover:bg-accent transition-colors"
                >
                  {t("appointments.calendarView.cancel")}
                </button>
              </div>

              {/* Notes Section */}
              <div className="border-t pt-4 mt-4">
<label className="block text-xs font-medium mb-1">
  <Search className="w-4 h-4 mr-1 text-indigo-600" />
  {t("appointments.notes")}
</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  className="w-full px-3 py-1.5 text-sm border border-border rounded-md focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-background"
                  placeholder={t("appointments.calendarView.notesPlaceholder")}
                />
              </div>

              {/* Deposit Payment Section */}
              <div className="border-t pt-4 mt-4">
                <label className="block text-xs font-medium mb-1 flex items-center">
                  <Euro className="w-4 h-4 mr-1 text-indigo-600" />
                  {t("appointments.deposit_payment")}
                </label>
                <div className="space-y-2">
                  <label className="flex items-center">
                    <input
                      type="checkbox"
                      checked={depositRequired}
                      onChange={(e) => setDepositRequired(e.target.checked)}
                      className="w-3 h-3 text-indigo-600 border-gray-300 rounded focus:ring-indigo-500"
                    />
                    <span className="ml-2 text-xs text-gray-700">
                      {t("appointments.require_deposit")}
                    </span>
                  </label>

                  {depositRequired && (
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">
                        {t("appointments.deposit_amount", { currency: currencySymbol(money) })}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={depositAmount}
                        onChange={(e) => setDepositAmount(e.target.value)}
                        className="w-full px-3 py-1.5 text-sm border border-border rounded-md focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-background"
                        placeholder="0.00"
                      />
                      <p className="text-xs text-gray-500 mt-1">
                        {t("appointments.calendarView.depositHint")}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Commission Rate (Admin/Owner only) */}
              <div className="border-t pt-4 mt-4">
                <label className="block text-xs font-medium mb-1 flex items-center">
                  <Percent className="w-4 h-4 mr-1 text-indigo-600" />
                  {t("appointments.commission_rate")} (%)
                </label>
                <div className="space-y-2">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={commissionRate}
                    onChange={(e) => setCommissionRate(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm border border-border rounded-md focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-background"
                    placeholder={t("appointments.calendarView.commissionPlaceholder")}
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    {t("appointments.calendarView.commissionHint")}
                  </p>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
      {/* This layer lets clicks through to the calendar; the dialog takes them. */}
      <div className="pointer-events-auto">
        <ConfirmDialog
          open={outsideHoursReason !== null}
          title={t("appointments.calendarView.outsideHours.title")}
          description={
            <>
              {outsideHoursReason} {t("appointments.calendarView.outsideHours.hint")}
            </>
          }
          confirmLabel={t("appointments.calendarView.outsideHours.confirm")}
          loading={loading}
          onCancel={() => setOutsideHoursReason(null)}
          onConfirm={() => handleSubmit(true)}
        />
      </div>
    </div>
  );
};
