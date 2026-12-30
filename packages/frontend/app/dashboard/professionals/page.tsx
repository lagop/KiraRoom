"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import apiClient from "@/lib/api";
import { formatPercent } from "@/lib/commissions-format";
import { useSalonDateLocale } from "@/lib/salon-money";
import { shownEmail } from "@/lib/placeholder-email";
import type { PendingCommissionRates } from "@/lib/api";
import { Card } from "@/src/components/ui/Card";
import { Button } from "@/src/components/ui/Button";
import { Input } from "@/src/components/ui/Input";
import { Plus, Pencil, Trash2, Power, CalendarClock } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { RateChangeOption } from "@/components/commissions/RateChangeOption";
import { useTranslations } from "@/lib/use-translation";
import { HelpHint } from "@/components/help/help-hint";
import { HoursConflictDialog } from "@/components/time-off/HoursConflictDialog";
import type { TimeOffConflict } from "@/lib/time-off";
import { lastDayLabel } from "@/lib/last-day";
import { PanelAccessBlock } from "@/src/components/team/panel-access";
import type { PanelAccess } from "@/lib/panel-access";
import {
  commissionRateFieldValue,
  commissionRateForCreate,
  commissionRateForUpdate,
} from "@/lib/commission-rate-field";

// Local type definitions
interface Service {
  id: string;
  name: string;
  category: string;
}

interface Professional {
  id: string;
  createdAt: string;
  updatedAt: string;
  tenantId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  profileImage?: string;
  bio?: string;
  specialties: string[];
  position?: string;
  /** Percent; Prisma's Decimal arrives as a string. None: the salon's default applies. */
  commissionRate?: number | string | null;
  /** "Comisión de productos", the same way. */
  productCommissionRate?: number | string | null;
  hireDate?: string;
  /** Their last day in the salon, when they leave. */
  terminationDate?: string | null;
  isActive: boolean;
  services?: {
    serviceId: string;
    service: {
      id: string;
      name: string;
      category: string;
    };
  }[];
  /** Their own login to the panel (see PanelAccessBlock). */
  panelAccess?: PanelAccess;
}

function ProfessionalsPageContent() {
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const t = useTranslations();
  const rateLocale = useSalonDateLocale();
  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingProfessional, setEditingProfessional] =
    useState<Professional | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    profileImage: "",
    bio: "",
    specialties: "",
    position: "",
    commissionRate: "",
    productCommissionRate: "",
    hireDate: "",
    terminationDate: "",
    isActive: true,
    serviceIds: [] as string[],
  });

  // The rate as the modal opened it: an update sends it only when changed.
  const [initialCommissionRate, setInitialCommissionRate] = useState("");
  const [initialProductCommissionRate, setInitialProductCommissionRate] = useState("");
  // With a new rate: also for what is not paid out yet (off by default).
  const [rateToPending, setRateToPending] = useState(false);
  const [pendingRates, setPendingRates] = useState<PendingCommissionRates | null>(null);
  const rateChanged =
    !!editingProfessional &&
    (commissionRateForUpdate(formData.commissionRate, initialCommissionRate) !== undefined ||
      commissionRateForUpdate(formData.productCommissionRate, initialProductCommissionRate) !== undefined);

  // Pending at a percentage she no longer has: the box was not ticked the day it changed.
  const otherRates = pendingRates ? [...pendingRates.service.others, ...pendingRates.product.others] : [];
  const pendingAtOther =
    editingProfessional && !rateChanged && otherRates.length > 0
      ? {
          count: otherRates.reduce((n, o) => n + o.count, 0),
          rates: [...new Set(otherRates.map((o) => formatPercent(o.rate, rateLocale)))].join(", "),
        }
      : null;

  // Why the drawer's save failed, shown inside the drawer: the page's own
  // error banner is behind it (the drawer covers the whole screen).
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // What they already have after a new last day, before saving it.
  const [lastDayConflicts, setLastDayConflicts] = useState<TimeOffConflict[] | null>(null);

  // Deleting and deactivating are confirmed in the panel's dialog.
  const [confirmDelete, setConfirmDelete] = useState<Professional | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState<
    { professional: Professional; upcoming: number | null } | null
  >(null);
  const [busy, setBusy] = useState(false);
  // Services nobody was ticked for: whether the rest of the team keeps them.
  const [othersKeep, setOthersKeep] = useState(true);

  // Password change dialog state
  const [showPasswordDialog, setShowPasswordDialog] = useState(false);
  const [passwordData, setPasswordData] = useState({
    newPassword: "",
    confirmPassword: "",
  });

  useEffect(() => {
    fetchProfessionals();
    fetchServices();
  }, []);

  // Check for ?new=true query parameter to open add professional form
  useEffect(() => {
    if (searchParams?.get("new") === "true") {
      setShowForm(true);
    }
  }, [searchParams]);

  const fetchServices = async () => {
    try {
      const data = await apiClient.getServices();
      setServices(data);
    } catch (err) {
      // No invented catalogue: its ids do not exist, so assigning one to a
      // professional failed on save.
      console.error("Failed to fetch services:", err);
      setServices([]);
    }
  };

  const fetchProfessionals = async () => {
    try {
      setLoading(true);
      const response = await apiClient.getProfessionals();

      // The admin endpoint returns { data: Professional[], total, page, limit, totalPages }
      // We need to extract the data array
      const professionalsData = Array.isArray(response)
        ? response
        : (response as any)?.data || [];

      // Ensure services are properly included in the response
      const professionalsWithServices = professionalsData.map(
        (professional: any) => ({
          ...professional,
          services: professional.services || [],
        }),
      ) as Professional[];

      setProfessionals(professionalsWithServices);
      setError(null);
    } catch (err) {
      // No invented team. This used to show mock professionals (Maria
      // Garcia, John Smith) and clear the error, so a failed load looked like
      // a salon with two staff members nobody had hired.
      console.error("fetchProfessionals error:", err);
      setProfessionals([]);
      setError(err instanceof Error ? err.message : t("professionals.list.loadError"));
    } finally {
      setLoading(false);
    }
  };

  // Ticked here and by nobody else active: the whole team does them today,
  // and naming one person leaves them to that person on the web.
  const rest = professionals.filter((p) => p.isActive && p.id !== editingProfessional?.id);
  const tickedBy = (list: Professional[]) =>
    new Set(list.flatMap((p) => (p.services ?? []).map((s) => s.serviceId || s.service?.id)));
  const takenAlready = tickedBy(professionals.filter((p) => p.isActive));
  const onlyTheirs =
    rest.length > 0 ? services.filter((s) => formData.serviceIds.includes(s.id) && !takenAlready.has(s.id)) : [];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void save(false);
  };

  const save = async (lastDayAccepted: boolean) => {
    setFormError(null);
    setSaving(true);
    try {
      const savedLastDay = editingProfessional?.terminationDate?.split("T")[0] ?? "";
      if (editingProfessional && formData.terminationDate && formData.terminationDate !== savedLastDay && !lastDayAccepted) {
        const { conflicts } = await apiClient.previewLastDay(editingProfessional.id, formData.terminationDate);
        if (conflicts.length > 0) {
          setLastDayConflicts(conflicts);
          return;
        }
      }
      setLastDayConflicts(null);
      const specialtiesArray = formData.specialties
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      if (editingProfessional) {
        // Build update payload with only non-empty/undefined values
        const updateData: Record<string, any> = {};

        if (formData.firstName) updateData.firstName = formData.firstName;
        // Optional, so it can be emptied.
        updateData.lastName = formData.lastName.trim();
        if (formData.email) updateData.email = formData.email;
        if (formData.phone) updateData.phone = formData.phone;
        if (formData.profileImage)
          updateData.profileImage = formData.profileImage;
        if (formData.bio) updateData.bio = formData.bio;
        if (specialtiesArray.length > 0)
          updateData.specialties = specialtiesArray;
        if (formData.position) updateData.position = formData.position;
        // 0 is a rate, emptied clears it (null), untouched is left out.
        const commissionRate = commissionRateForUpdate(
          formData.commissionRate,
          initialCommissionRate,
        );
        if (commissionRate !== undefined)
          updateData.commissionRate = commissionRate;
        const productCommissionRate = commissionRateForUpdate(
          formData.productCommissionRate,
          initialProductCommissionRate,
        );
        if (productCommissionRate !== undefined)
          updateData.productCommissionRate = productCommissionRate;
        if ((rateChanged || pendingAtOther) && rateToPending) updateData.applyRateToPending = true;
        if (formData.hireDate) updateData.hireDate = formData.hireDate;
        // Emptied, they stay after all.
        if (formData.terminationDate !== savedLastDay) updateData.terminationDate = formData.terminationDate || null;
        updateData.isActive = formData.isActive;
        // Always sent, the form having loaded them: an empty list now
        // clears them (the last service could not be unticked).
        updateData.serviceIds = formData.serviceIds;
        if (onlyTheirs.length > 0) updateData.othersKeepServices = othersKeep;

        await (apiClient as any).updateProfessional(
          editingProfessional.id,
          updateData,
        );
      } else {
        await (apiClient as any).createProfessional({
          firstName: formData.firstName,
          lastName: formData.lastName,
          email: formData.email.trim() || undefined,
          phone: formData.phone || undefined,
          profileImage: formData.profileImage || undefined,
          bio: formData.bio || undefined,
          specialties: specialtiesArray,
          position: formData.position || undefined,
          commissionRate: commissionRateForCreate(formData.commissionRate),
          productCommissionRate: commissionRateForCreate(formData.productCommissionRate),
          hireDate: formData.hireDate ? new Date(formData.hireDate) : undefined,
          terminationDate: formData.terminationDate || undefined,
          serviceIds: formData.serviceIds,
          ...(onlyTheirs.length > 0 ? { othersKeepServices: othersKeep } : {}),
        });
      }

      setShowForm(false);
      setEditingProfessional(null);
      setOthersKeep(true);
      setFormData({
        firstName: "",
        lastName: "",
        email: "",
        phone: "",
        profileImage: "",
        bio: "",
        specialties: "",
        position: "",
        commissionRate: "",
        productCommissionRate: "",
        hireDate: "",
        terminationDate: "",
        isActive: true,
        serviceIds: [],
      });
      fetchProfessionals();
    } catch (err) {
      // Inside the drawer, where the user is looking; the server says why
      // (in Spanish), e.g. an email already in use or the plan's limit.
      setFormError(
        err instanceof Error && err.message
          ? err.message
          : t("professionals.list.saveError"),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (professional: Professional) => {
    // Direct access to services
    const services = professional.services || [];

    // Extract service IDs - use serviceId first, then fallback to service.id
    const serviceIds = Array.isArray(services)
      ? services
          .map((ps) => ps.serviceId || ps.service?.id)
          .filter((id): id is string => typeof id === "string")
      : [];

    setFormError(null);
    setOthersKeep(true);
    setEditingProfessional(professional);
    setRateToPending(false);
    setPendingRates(null);
    // Only an aid: without it the form works as before.
    apiClient
      .getPendingCommissionRates(professional.id)
      .then((rates) => setPendingRates(rates))
      .catch(() => undefined);
    setInitialCommissionRate(commissionRateFieldValue(professional.commissionRate));
    setInitialProductCommissionRate(commissionRateFieldValue(professional.productCommissionRate));
    setFormData({
      firstName: professional.firstName,
      lastName: professional.lastName,
      email: shownEmail(professional.email),
      phone: professional.phone || "",
      profileImage: professional.profileImage || "",
      bio: professional.bio || "",
      specialties: professional.specialties.join(", "),
      position: professional.position || "",
      commissionRate: commissionRateFieldValue(professional.commissionRate),
      productCommissionRate: commissionRateFieldValue(professional.productCommissionRate),
      hireDate: professional.hireDate
        ? professional.hireDate.split("T")[0]
        : "",
      terminationDate: professional.terminationDate?.split("T")[0] ?? "",
      isActive: professional.isActive,
      serviceIds,
    });
    setShowForm(true);
  };

  const performDelete = async () => {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      // With appointments they are history: the server deactivates them
      // instead, and the reloaded list shows them inactive.
      const { deactivated } = await apiClient.deleteProfessional(confirmDelete.id);
      toast({
        title: t(
          deactivated
            ? "professionals.professional_deactivated"
            : "professionals.professional_deleted",
        ),
        description: t(
          deactivated
            ? "professionals.professional_deactivated_history"
            : "professionals.professional_deleted_success",
        ),
        variant: "default",
      });
      fetchProfessionals();
    } catch (err) {
      // The server says why (e.g. they have history), in Spanish.
      toast({
        title: t("professionals.failed_to_delete"),
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
      setConfirmDelete(null);
    }
  };

  const setActive = async (professional: Professional, isActive: boolean) => {
    setBusy(true);
    try {
      // Deactivating has its own route, allowed while read-only: a salon
      // over its plan's limit can bring its team down before paying (D8).
      if (isActive) await apiClient.updateProfessional(professional.id, { isActive });
      else await apiClient.deactivateProfessional(professional.id);
      fetchProfessionals();
    } catch (err) {
      // The real reason, e.g. the plan's limit of active professionals.
      toast({
        title: isActive ? t("professionals.list.activateError") : t("professionals.list.deactivateError"),
        description:
          err instanceof Error && err.message ? err.message : t("professionals.list.tryAgainShortly"),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
      setConfirmDeactivate(null);
    }
  };

  const handleToggleActive = async (professional: Professional) => {
    if (!professional.isActive) {
      await setActive(professional, true);
      return;
    }
    // Deactivating is confirmed, with what it leaves behind: their upcoming
    // appointments (they are not cancelled or moved by themselves).
    setConfirmDeactivate({ professional, upcoming: null });
    try {
      const { count } = await apiClient.getProfessionalUpcomingCount(professional.id);
      setConfirmDeactivate((current) =>
        current?.professional.id === professional.id ? { professional, upcoming: count } : current,
      );
    } catch {
      // The dialog still works without the number.
    }
  };

  const closeForm = () => {
    setShowForm(false);
    setFormError(null);
    setEditingProfessional(null);
    setFormData({
      firstName: "",
      lastName: "",
      email: "",
      phone: "",
      profileImage: "",
      bio: "",
      specialties: "",
      position: "",
      commissionRate: "",
      productCommissionRate: "",
      hireDate: "",
      terminationDate: "",
      isActive: true,
      serviceIds: [],
    });
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProfessional) return;

    if (passwordData.newPassword !== passwordData.confirmPassword) {
      toast({
        title: t("common.error"),
        description: t("professionals.list.passwordsDontMatch"),
        variant: "destructive",
      });
      return;
    }

    try {
      await apiClient.changeProfessionalPassword(editingProfessional.id, {
        newPassword: passwordData.newPassword,
      });

      toast({
        title: t("professionals.list.passwordUpdated"),
        description: t("professionals.list.passwordUpdatedText"),
      });

      setShowPasswordDialog(false);
      setPasswordData({
        newPassword: "",
        confirmPassword: "",
      });
    } catch (err) {
      console.error("Error changing password:", err);
      toast({
        title: t("common.error"),
        description: err instanceof Error ? err.message : t("professionals.list.passwordError"),
        variant: "destructive",
      });
    }
  };

  const conflictDialog = (
    <HoursConflictDialog
      lastDay
      conflicts={lastDayConflicts}
      saving={saving}
      onCancel={() => setLastDayConflicts(null)}
      onConfirm={() => void save(true)}
    />
  );

  // One they already have is not taken away here; without one, it can wait.
  const emailNeeded = !!editingProfessional && !!shownEmail(editingProfessional.email);

  return (
    <div className="p-6">
      <div className="flex flex-col gap-3 mb-6 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold truncate">{t("professionals.title")}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => setShowForm(true)}>
            <Plus className="w-4 h-4 mr-2" />
            {t("professionals.add_professional")}
          </Button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 text-red-600 p-4 rounded-lg mb-4">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-center py-8">{t("professionals.loading")}</div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {professionals.map((professional) => (
            <Card key={professional.id} className="p-4 flex flex-col">
              <div className="flex items-start gap-4">
                {professional.profileImage ? (
                  <img
                    src={professional.profileImage}
                    alt={`${professional.firstName} ${professional.lastName}`}
                    className="w-16 h-16 object-cover rounded-lg flex-shrink-0"
                    style={{ maxWidth: "100%", height: "auto" }}
                  />
                ) : (
                  <div className="w-16 h-16 bg-indigo-100 rounded-lg flex items-center justify-center flex-shrink-0">
                    <span className="text-indigo-600 font-bold text-xl">
                      {professional.firstName.charAt(0)}
                      {professional.lastName.charAt(0)}
                    </span>
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between items-start mb-1">
                    <div className="min-w-0">
                      <h3 className="font-semibold text-lg break-words">
                        {professional.firstName} {professional.lastName}
                      </h3>
                      <p className="text-gray-500 text-sm break-words">
                        {shownEmail(professional.email)}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-1 text-xs rounded-full flex-shrink-0 ml-2 ${
                        professional.isActive
                          ? "bg-green-100 text-green-800"
                          : "bg-gray-100 text-gray-800"
                      }`}
                    >
                      {professional.isActive
                        ? t("professionals.active")
                        : t("professionals.inactive")}
                    </span>
                  </div>

                  <div className="mb-3">
                    <p className="text-sm text-gray-600 break-words">
                      <span className="font-medium">
                        {t("professionals.specialties")}:
                      </span>{" "}
                      {professional.specialties.length > 0
                        ? professional.specialties.join(", ")
                        : t("professionals.none_listed")}
                    </p>
                    {professional.position && (
                      <p className="text-sm text-gray-600 break-words">
                        <span className="font-medium">
                          {t("professionals.position")}:
                        </span>{" "}
                        {professional.position}
                      </p>
                    )}
                    {professional.isActive && professional.terminationDate && (
                      <p className="mt-1 text-sm text-amber-700 break-words">
                        {lastDayLabel(professional.terminationDate, rateLocale, t)}
                      </p>
                    )}
                  </div>

                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => handleEdit(professional)}
                      title={t("professionals.edit_tooltip")}
                    >
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => handleToggleActive(professional)}
                      title={
                        professional.isActive
                          ? t("professionals.deactivate_tooltip")
                          : t("professionals.activate_tooltip")
                      }
                    >
                      <Power className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="destructive"
                      size="icon"
                      onClick={() => setConfirmDelete(professional)}
                      title={t("professionals.delete_tooltip")}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                    {/* The weekly schedule, time off and locations live on the
                        professional's own page, which nothing here linked to:
                        it was reachable only from an appointment («Ver perfil»). */}
                    <Link
                      href={`/dashboard/professionals/${professional.id}/edit`}
                      className="inline-flex h-10 items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50"
                    >
                      <CalendarClock className="w-4 h-4" />
                      {t("professionals.list.scheduleLink")}
                    </Link>
                  </div>
                  <PanelAccessBlock
                    professionalId={professional.id}
                    name={`${professional.firstName} ${professional.lastName}`}
                    email={shownEmail(professional.email)}
                    access={professional.panelAccess}
                  />
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Form Drawer */}
      {showForm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-end z-50">
          <div className="bg-white w-full max-w-3xl h-full p-6 overflow-y-auto">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold">
                {editingProfessional
                  ? t("professionals.edit_professional")
                  : t("professionals.add_professional_title")}
              </h2>
              <button
                onClick={closeForm}
                className="text-gray-500 hover:text-gray-700"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {formError && (
                <div role="alert" className="bg-red-50 text-red-700 p-3 rounded-lg text-sm">
                  {formError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">
                    {t("professionals.first_name")} *
                  </label>
                  <Input
                    value={formData.firstName}
                    onChange={(e) =>
                      setFormData({ ...formData, firstName: e.target.value })
                    }
                    required
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">
                    {t("professionals.last_name")} {t("professionals.optional")}
                  </label>
                  <Input
                    value={formData.lastName}
                    onChange={(e) =>
                      setFormData({ ...formData, lastName: e.target.value })
                    }
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  {t("professionals.email")}{emailNeeded ? " *" : ` ${t("professionals.optional")}`}
                </label>
                <Input
                  type="email"
                  value={formData.email}
                  onChange={(e) =>
                    setFormData({ ...formData, email: e.target.value })
                  }
                  required={emailNeeded}
                />
                {!emailNeeded && (
                  <p className="mt-1 text-xs text-gray-500">{t("professionals.email_optional_hint")}</p>
                )}
                {editingProfessional?.panelAccess?.status === "active" && (
                  <button
                    type="button"
                    onClick={() => setShowPasswordDialog(true)}
                    className="text-sm text-indigo-600 hover:text-indigo-800 mt-1 block"
                  > {t("professionals.change_password")}</button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">
                    {t("professionals.phone")}
                  </label>
                  <Input
                    type="tel"
                    value={formData.phone}
                    onChange={(e) =>
                      setFormData({ ...formData, phone: e.target.value })
                    }
                    placeholder={t("professionals.placeholderPhone")}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">
                    {t("professionals.hire_date")}
                  </label>
                  <Input
                    type="date"
                    value={formData.hireDate}
                    onChange={(e) =>
                      setFormData({ ...formData, hireDate: e.target.value })
                    }
                  />
                  <p className="mt-1 text-xs text-gray-500">{t("professionals.list.hireDateHint")}</p>
                </div>

                <div>
                  <label htmlFor="professional-last-day" className="block text-sm font-medium mb-1">
                    {t("professionals.list.lastDay")}
                  </label>
                  <Input
                    id="professional-last-day"
                    type="date"
                    min={formData.hireDate || undefined}
                    value={formData.terminationDate}
                    onChange={(e) =>
                      setFormData({ ...formData, terminationDate: e.target.value })
                    }
                  />
                  <p className="mt-1 text-xs text-gray-500">{t("professionals.list.lastDayHint")}</p>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  {t("professionals.profile_image")}
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      const reader = new FileReader();
                      reader.onloadend = () => {
                        setFormData({
                          ...formData,
                          profileImage: reader.result as string,
                        });
                      };
                      reader.readAsDataURL(file);
                    }
                  }}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                />
                {formData.profileImage && (
                  <div className="mt-2">
                    <img
                      src={formData.profileImage}
                      alt={t("professionals.list.imagePreview")}
                      className="w-20 h-20 object-cover rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setFormData({ ...formData, profileImage: "" })
                      }
                      className="text-red-500 text-sm mt-1"
                    >
                      {t("professionals.remove")}
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  {t("professionals.bio")}
                </label>
                <textarea
                  value={formData.bio}
                  onChange={(e) =>
                    setFormData({ ...formData, bio: e.target.value })
                  }
                  rows={3}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                  placeholder={t("professionals.placeholderBio")}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">
                    {t("professionals.position")}
                  </label>
                  <Input
                    value={formData.position}
                    onChange={(e) =>
                      setFormData({ ...formData, position: e.target.value })
                    }
                    placeholder={t("professionals.placeholderSpecialty")}
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center gap-1">
                    <label className="block text-sm font-medium">
                      {t("professionals.commission_rate")}
                    </label>
                    <HelpHint
                      topic={t("helpHint.commission_rate_topic")}
                      text={t("helpHint.commission_rate")}
                      slug="como-se-calculan-las-comisiones"
                    />
                  </div>
                  <Input
                    type="number"
                    value={formData.commissionRate}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        commissionRate: e.target.value,
                      })
                    }
                    placeholder={t("professionals.commission_rate_empty")}
                    min="0"
                    max="100"
                    step="0.01"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">
                    {t("professionals.product_commission_rate")}
                  </label>
                  <Input
                    type="number"
                    value={formData.productCommissionRate}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        productCommissionRate: e.target.value,
                      })
                    }
                    placeholder={t("professionals.product_commission_rate_empty")}
                    min="0"
                    max="100"
                    step="0.01"
                  />
                </div>
              </div>

              {(rateChanged || pendingAtOther) && (
                <RateChangeOption
                  checked={rateToPending}
                  onChange={setRateToPending}
                  disabled={saving}
                  pending={pendingAtOther ?? undefined}
                />
              )}

              <div>
                <label className="block text-sm font-medium mb-1">
                  {t("professionals.specialties_comma_separated")}
                </label>
                <Input
                  value={formData.specialties}
                  onChange={(e) =>
                    setFormData({ ...formData, specialties: e.target.value })
                  }
                  placeholder={t("professionals.placeholderSpecialties")}
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  {t("professionals.services")}
                </label>
                <div className="mt-1 grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {services.map((service) => (
                    <label
                      key={service.id}
                      className="flex items-center space-x-2 p-2 border border-gray-200 rounded-md cursor-pointer hover:bg-gray-50"
                    >
                      <input
                        type="checkbox"
                        checked={formData.serviceIds.includes(service.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setFormData({
                              ...formData,
                              serviceIds: [...formData.serviceIds, service.id],
                            });
                          } else {
                            setFormData({
                              ...formData,
                              serviceIds: formData.serviceIds.filter(
                                (id) => id !== service.id,
                              ),
                            });
                          }
                        }}
                        className="text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="text-sm text-gray-700">
                        {service.name}
                      </span>
                    </label>
                  ))}
                </div>
                {onlyTheirs.length > 0 && (
                  <label className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={othersKeep}
                      onChange={(e) => setOthersKeep(e.target.checked)}
                    />
                    <span>
                      {t("professionals.list.othersKeep", { services: onlyTheirs.map((s) => s.name).join(", ") })}
                      <span className="mt-1 block text-xs">
                        {t(othersKeep ? "professionals.list.othersKeepOn" : "professionals.list.othersKeepOff")}
                      </span>
                    </span>
                  </label>
                )}
              </div>

              <div className="flex items-center space-x-2">
                <input
                  type="checkbox"
                  id="isActive"
                  checked={formData.isActive}
                  onChange={(e) =>
                    setFormData({ ...formData, isActive: e.target.checked })
                  }
                  className="text-indigo-600 focus:ring-indigo-500"
                />
                <label htmlFor="isActive" className="text-sm text-gray-700">
                  {t("professionals.active")}
                </label>
              </div>
              {editingProfessional?.isActive && !formData.isActive && (
                <p className="text-xs text-amber-700 -mt-2">
                  {t("professionals.list.deactivateNote")}
                </p>
              )}
              {editingProfessional?.panelAccess?.status === "active" &&
                formData.email.trim().toLowerCase() !== shownEmail(editingProfessional.email).toLowerCase() && (
                  <p className="text-xs text-amber-700 -mt-2">
                    {t("professionals.list.emailChangeNote")}
                  </p>
                )}

              <div className="flex justify-end space-x-2 pt-6">
                <Button type="button" variant="outline" onClick={closeForm}>
                  {t("professionals.cancel")}
                </Button>
                <Button type="submit" disabled={saving}>
                  {editingProfessional
                    ? t("professionals.update_professional")
                    : t("professionals.create_professional")}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!confirmDelete}
        title={t("professionals.list.deleteTitle", {
          firstName: confirmDelete?.firstName ?? "",
          lastName: confirmDelete?.lastName ?? "",
        })}
        description={
          <div className="space-y-2">
            <p>{t("professionals.list.deleteHistory")}</p>
            <p>{t("professionals.list.deleteAccess")}</p>
          </div>
        }
        confirmLabel={t("professionals.list.deleteConfirm")}
        destructive
        loading={busy}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={performDelete}
      />

      <ConfirmDialog
        open={!!confirmDeactivate}
        title={t("professionals.list.deactivateTitle", {
          firstName: confirmDeactivate?.professional.firstName ?? "",
          lastName: confirmDeactivate?.professional.lastName ?? "",
        })}
        description={
          <div className="space-y-2">
            <p>{t("professionals.list.deactivateBooking")}</p>
            <p>
              {confirmDeactivate?.upcoming == null
                ? t("professionals.list.checkingUpcoming")
                : confirmDeactivate.upcoming === 0
                  ? t("professionals.list.noUpcoming")
                  : t(
                      confirmDeactivate.upcoming === 1
                        ? "professionals.list.upcomingOne"
                        : "professionals.list.upcomingMany",
                      { count: confirmDeactivate.upcoming },
                    )}
            </p>
            <p>{t("professionals.list.deactivateAccess")}</p>
          </div>
        }
        confirmLabel={t("professionals.list.deactivateConfirm")}
        destructive
        loading={busy}
        onCancel={() => setConfirmDeactivate(null)}
        onConfirm={() => confirmDeactivate && setActive(confirmDeactivate.professional, false)}
      />

      {/* Password Change Dialog */}
      {showPasswordDialog && editingProfessional && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full mx-4">
            <div className="flex items-center justify-between p-6 border-b">
              <h3 className="text-lg font-semibold text-gray-900"> {t("professionals.change_password")}</h3>
              <button
                onClick={() => setShowPasswordDialog(false)}
                className="text-gray-400 hover:text-gray-600 transition-colors"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handlePasswordChange} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t("professionals.list.newPassword")}
                </label>
                <Input
                  type="password"
                  value={passwordData.newPassword}
                  onChange={(e) =>
                    setPasswordData({
                      ...passwordData,
                      newPassword: e.target.value,
                    })
                  }
                  required
                  placeholder={t("professionals.new_password")}
                  minLength={8}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t("professionals.list.confirmNewPassword")}
                </label>
                <Input
                  type="password"
                  value={passwordData.confirmPassword}
                  onChange={(e) =>
                    setPasswordData({
                      ...passwordData,
                      confirmPassword: e.target.value,
                    })
                  }
                  required
                  placeholder={t("professionals.confirm_new_password")}
                  minLength={8}
                />
              </div>

              <div className="flex justify-end space-x-3 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowPasswordDialog(false)}
                >
                  {t("professionals.cancel")}
                </Button>
                <Button type="submit">{t("professionals.change_password")}</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {conflictDialog}
    </div>
  );
}

// useSearchParams() needs a Suspense boundary for the page to prerender
// (required since Next.js 14.1; 14.0 let it through).
export default function ProfessionalsPage() {
  return (
    <Suspense fallback={null}>
      <ProfessionalsPageContent />
    </Suspense>
  );
}
