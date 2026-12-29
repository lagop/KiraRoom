"use client";

import { useState, useEffect } from "react";
import {
  Settings,
  Store,
  Calendar,
  Users,
  Check,
  MessageCircle,
} from "lucide-react";
import apiClient from "@/lib/api";
import { getCurrentUser } from "@/lib/utils";
import { useTranslations } from "@/lib/use-translation";
import { SALON_TIMEZONES, type SalonAddress } from "@kira/shared";
import { CanaryTimezoneHint } from "@/components/settings/CanaryTimezoneHint";
import { SalonHoursField } from "@/components/settings/SalonHoursField";
import { HoursConflictDialog } from "@/components/time-off/HoursConflictDialog";
import type { TimeOffConflict } from "@/lib/time-off";
import { salonHoursProblem } from "@/lib/salon-hours";
import {
  BOOKING_SLOT_OPTIONS,
  settingsFromTenant,
  tenantUpdateFrom,
} from "@/lib/general-settings";
import Link from "next/link";
import { RichText } from "@/components/rich-text";

/**
 * The fields of each tab. Every one is saved on the tenant
 * (lib/general-settings.ts), except the cross-booking switch, which has its
 * own endpoint. The page used to list many more -- fees, payment methods,
 * user roles, session and password policies, goals, themes, message texts --
 * that nothing saved or read; they were shown disabled under "Próximamente"
 * and are gone. Where the real setting lives on another page, the tab links
 * to it (TAB_LINKS).
 */
const defaultSettingsData = {
  general: [
    {
      id: "businessName",
      labelKey: "settings.fields.businessName.label",
      type: "text",
      descriptionKey: "settings.fields.businessName.description",
    },
    {
      id: "address",
      labelKey: "settings.fields.address.label",
      type: "text",
      descriptionKey: "settings.fields.address.description",
    },
    {
      id: "contactPhone",
      labelKey: "settings.fields.contactPhone.label",
      type: "text",
      descriptionKey: "settings.fields.contactPhone.description",
    },
    {
      id: "contactEmail",
      labelKey: "settings.fields.contactEmail.label",
      type: "email",
      descriptionKey: "settings.fields.contactEmail.description",
    },
    {
      id: "instagram",
      label: "Instagram",
      type: "text",
      placeholderKey: "settings.fields.instagram.placeholder",
      descriptionKey: "settings.fields.instagram.description",
    },
    {
      id: "facebook",
      label: "Facebook",
      type: "text",
      placeholderKey: "settings.fields.facebook.placeholder",
      descriptionKey: "settings.fields.facebook.description",
    },
    {
      // The salon's own week, with shifts (components/settings/SalonHoursField).
      // It replaced a single opening/closing pair for every day and a
      // "working days" list that was never saved.
      id: "salonHours",
      labelKey: "settings.fields.salonHours.label",
      type: "salon-hours",
      descriptionKey: "settings.fields.salonHours.description",
    },
  ],
  preferences: [
    {
      id: "language",
      labelKey: "settings.fields.language.label",
      type: "select",
      // Each language in its own words: not translated.
      options: [
        { id: "es", label: "Español" },
        { id: "en", label: "English" },
      ],
      descriptionKey: "settings.fields.language.description",
    },
    {
      // There was no control for this at all. The screen read tenant.timezone
      // and sent it when it changed, but nothing could change it, so a salon
      // stayed on Europe/Madrid for good -- an hour off in the Canaries.
      id: "timezone",
      labelKey: "settings.fields.timezone.label",
      type: "select",
      options: SALON_TIMEZONES.map((tz) => ({ id: tz.value, label: tz.label })),
      descriptionKey: "settings.fields.timezone.description",
    },
    // No Moneda, Formato de fecha or Formato de hora: euros, DD/MM/YYYY and
    // 24 h everywhere, and changing them did nothing in the panel.
  ],
  services: [
    {
      // The step of the slot grid (backend getAvailableSlots), for every
      // place that offers free times.
      id: "bookingSlotMinutes",
      labelKey: "settings.fields.bookingSlotMinutes.label",
      type: "select",
      options: BOOKING_SLOT_OPTIONS.map((m) =>
        m === 60
          ? { id: String(m), labelKey: "settings.fields.bookingSlotMinutes.everyHour" }
          : { id: String(m), labelKey: "settings.fields.bookingSlotMinutes.everyMinutes", params: { minutes: m } },
      ),
      descriptionKey: "settings.fields.bookingSlotMinutes.description",
    },
    {
      // Informational: clients cancel by telling the salon and nothing
      // charges a fee. It said "sin cargo", as if a fee applied after it.
      id: "minCancelHours",
      labelKey: "settings.fields.minCancelHours.label",
      type: "select",
      options: [
        { id: "0", labelKey: "settings.fields.minCancelHours.noPolicy" },
        ...[2, 6, 12, 24, 48].map((hours) => ({
          id: String(hours),
          labelKey: "settings.fields.minCancelHours.hours",
          params: { hours },
        })),
      ],
      descriptionKey: "settings.fields.minCancelHours.description",
    },
    {
      id: "cancellationPolicyText",
      labelKey: "settings.fields.cancellationPolicyText.label",
      type: "textarea",
      maxLength: 1000,
      placeholderKey: "settings.fields.cancellationPolicyText.placeholder",
      descriptionKey: "settings.fields.cancellationPolicyText.description",
    },
    {
      id: "autoConfirmOnlineBookings",
      labelKey: "settings.fields.autoConfirmOnlineBookings.label",
      type: "switch",
      descriptionKey: "settings.fields.autoConfirmOnlineBookings.description",
    },
    {
      id: "timeOffEmailNotices",
      labelKey: "settings.fields.timeOffEmailNotices.label",
      type: "switch",
      descriptionKey: "settings.fields.timeOffEmailNotices.description",
    },
  ],
  receptionist: [
    {
      // Off: the page shows no chat and the public endpoint refuses it.
      // WhatsApp, Instagram and the rest have their own switches (Canales).
      id: "webChatEnabled",
      labelKey: "settings.fields.webChatEnabled.label",
      type: "switch",
      descriptionKey: "settings.fields.webChatEnabled.description",
    },
  ],
  users: [
    {
      id: "allowProfessionalCrossBooking",
      labelKey: "settings.fields.allowProfessionalCrossBooking.label",
      type: "switch",
      descriptionKey: "settings.fields.allowProfessionalCrossBooking.description",
      adminOnly: true, // Custom flag to show only to owner/admin
    },
  ],
};

/**
 * Settings that live on their own page, linked from the tab they used to sit
 * on. Each is one sentence of the catalogue; its <a> part is the link.
 */
const TAB_LINKS: Record<string, Array<{ textKey: string; href: string }>> = {
  general: [{ textKey: "settings.tabLinks.salon", href: "/dashboard/settings/salon" }],
  services: [{ textKey: "settings.tabLinks.whatsapp", href: "/dashboard/settings/whatsapp" }],
  receptionist: [
    { textKey: "settings.tabLinks.channels", href: "/dashboard/settings/channels" },
    { textKey: "settings.tabLinks.conversations", href: "/dashboard/conversaciones" },
  ],
  users: [{ textKey: "settings.tabLinks.security", href: "/dashboard/settings/seguridad" }],
};

/** An empty value of the right shape, for fields with nothing to show yet. */
function emptyValueFor(field: { type: string }) {
  if (field.type === "salon-hours") return null;
  if (field.type === "switch") return "false";
  return "";
}

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState("general");
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [settings, setSettings] = useState(() => {
    const initial: Record<string, any> = {};
    Object.values(defaultSettingsData)
      .flat()
      .forEach((field) => {
        initial[field.id] = emptyValueFor(field);
      });
    return initial;
  });
  // What the tenant holds, as field values: the baseline for "changed".
  const [savedSettings, setSavedSettings] = useState<Record<string, any>>({});
  // Where the salon is, to catch a Canarian salon left on Madrid time.
  const [address, setAddress] = useState<SalonAddress>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  // PATCH /auth/tenant is owner/admin only. Read after mount: reading
  // localStorage during render made the server and client renders disagree.
  const [canAccessAdminSettings, setCanAccessAdminSettings] = useState(false);
  useEffect(() => {
    const role = getCurrentUser()?.role;
    setCanAccessAdminSettings(role === "owner" || role === "admin");
  }, []);
  const [professionalCrossBooking, setProfessionalCrossBooking] =
    useState<boolean>(false);
  const [savedCrossBooking, setSavedCrossBooking] = useState<boolean>(false);
  const t = useTranslations();

  useEffect(() => {
    const loadTenantSettings = async () => {
      try {
        const tenant = await apiClient.getTenant();
        const fromTenant = settingsFromTenant(tenant);
        setSavedSettings(fromTenant);
        setAddress({
          street: tenant.street,
          city: tenant.city,
          postalCode: tenant.postalCode,
          state: tenant.state,
          country: tenant.country,
        });
        setSettings((prev) => ({ ...prev, ...fromTenant }));

        // Load professional cross-booking setting
        try {
          const crossBookingSetting =
            await apiClient.getProfessionalCrossBookingSetting();
          setProfessionalCrossBooking(
            crossBookingSetting.allowProfessionalCrossBooking,
          );
          setSavedCrossBooking(crossBookingSetting.allowProfessionalCrossBooking);
        } catch (error) {
          console.error(
            "Error loading professional cross-booking setting:",
            error,
          );
          // Default to false if API call fails
          setProfessionalCrossBooking(false);
        }
      } catch (error) {
        // Say so, rather than logging out: this sent the browser to /login on
        // any error, including a 500. The API client already handles 401.
        console.error("Error loading tenant settings:", error);
        setLoadError(error instanceof Error ? error.message : t("common.error"));
      }
    };

    loadTenantSettings();
  }, []);

  const [hoursConflicts, setHoursConflicts] = useState<TimeOffConflict[] | null>(null);

  const handleFieldChange = (fieldId: string, value: any) => {
    setSettings((prev) => ({
      ...prev,
      [fieldId]: value,
    }));
    setSuccess(false);
  };

  // "Cancelar" puts back what is saved; it used to only clear the tick.
  const handleCancel = () => {
    setSettings((prev) => ({ ...prev, ...savedSettings }));
    setProfessionalCrossBooking(savedCrossBooking);
    setSaveError(null);
    setSuccess(false);
  };

  /** `sure`: they have seen the appointments the new hours leave outside. */
  const handleSubmit = async (sure = false) => {
    setSaveError(null);

    // The salon's week, checked here so the reason shows next to the day
    // (the editor) and here, rather than as a 400 after saving.
    const hoursProblem = settings.salonHours ? salonHoursProblem(settings.salonHours) : null;
    if (hoursProblem) {
      setSaveError(hoursProblem);
      return;
    }

    setLoading(true);
    try {
      const tenantUpdate = tenantUpdateFrom(settings, savedSettings);
      if (!sure && tenantUpdate.openingHours) {
        const { conflicts } = await apiClient.previewHours({ hours: tenantUpdate.openingHours });
        if (conflicts.length > 0) {
          setHoursConflicts(conflicts);
          return;
        }
      }
      setHoursConflicts(null);
      if (Object.keys(tenantUpdate).length > 0) {
        await apiClient.updateTenant(tenantUpdate);
        // Read back: the server stores a handle as the profile URL.
        const fromTenant = settingsFromTenant(await apiClient.getTenant());
        setSavedSettings(fromTenant);
        setSettings((prev) => ({ ...prev, ...fromTenant }));
      }

      await apiClient.updateProfessionalCrossBookingSetting(
        professionalCrossBooking,
      );
      setSavedCrossBooking(professionalCrossBooking);

      setSuccess(true);
    } catch (error) {
      // It used to fail silently, the button simply returning to "save".
      console.error("Error updating settings:", error);
      setSaveError(error instanceof Error ? error.message : t("common.error"));
    } finally {
      setLoading(false);
    }
  };

  const renderInput = (field: any) => {
    // Skip rendering admin-only fields if user doesn't have permission
    if (field.adminOnly && !canAccessAdminSettings) {
      return null;
    }

    // Only the owner or an admin may change the salon's settings.
    const locked = !canAccessAdminSettings;
    const className = `w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500 outline-none transition-colors ${locked ? "opacity-50 cursor-not-allowed" : ""}`;

    switch (field.type) {
      case "text":
      case "email":
        return (
          <input
            type={field.type}
            value={settings[field.id]}
            placeholder={field.placeholderKey ? t(field.placeholderKey) : undefined}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            disabled={locked}
            className={className}
          />
        );

      case "textarea":
        return (
          <textarea
            value={settings[field.id]}
            placeholder={field.placeholderKey ? t(field.placeholderKey) : undefined}
            maxLength={field.maxLength}
            rows={3}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            disabled={locked}
            className={className}
          />
        );

      case "select":
        return (
          <select
            value={settings[field.id]}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            disabled={locked}
            className={className}
          >
            {settings[field.id] === "" && <option value="" />}
            {settings[field.id] !== "" &&
              !field.options.some((o: any) => o.id === settings[field.id]) && (
                <option value={settings[field.id]}>{settings[field.id]}</option>
              )}
            {field.options.map((option: any) => (
              <option key={option.id} value={option.id}>
                {option.labelKey ? t(option.labelKey, option.params) : option.label}
              </option>
            ))}
          </select>
        );

      case "switch": {
        // The cross-booking setting has its own endpoint and state.
        const isProfessionalCrossBooking =
          field.id === "allowProfessionalCrossBooking";
        const checked = isProfessionalCrossBooking
          ? professionalCrossBooking
          : settings[field.id] === "true";
        const onChange = isProfessionalCrossBooking
          ? (e: React.ChangeEvent<HTMLInputElement>) => {
              setProfessionalCrossBooking(e.target.checked);
              setSuccess(false);
            }
          : (e: React.ChangeEvent<HTMLInputElement>) =>
              handleFieldChange(field.id, e.target.checked ? "true" : "false");

        return (
          <label
            className={`relative inline-flex items-center ${locked ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
          >
            <input
              type="checkbox"
              checked={checked}
              disabled={locked}
              onChange={onChange}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-purple-800 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-purple-600"></div>
          </label>
        );
      }

      case "salon-hours":
        // Nothing to show until the tenant is read: never a made-up week.
        return settings.salonHours ? (
          <SalonHoursField
            value={settings.salonHours}
            onChange={(next) => handleFieldChange("salonHours", next)}
            disabled={locked}
          />
        ) : null;

      default:
        return null;
    }
  };

  const tabConfig = [
    { id: "general", label: t("settings.general"), icon: Store },
    { id: "preferences", label: t("settings.preferences"), icon: Settings },
    { id: "services", label: t("settings.services"), icon: Calendar },
    // No "Pagos" tab: it asked salons for their own Stripe keys, which no
    // flow uses (there are no online payments from clients yet). The keys
    // already saved stay stored, encrypted. The tax rate is in Ajustes fiscales.
    { id: "receptionist", label: t("settings.receptionist"), icon: MessageCircle },
    { id: "users", label: t("settings.users"), icon: Users },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 truncate">
          {t("settings.title")}
        </h1>
        <p className="text-gray-500 mt-1">{t("settings.description")}</p>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {/* Tabs Navigation */}
        <div className="border-b border-gray-200">
          <nav className="flex flex-wrap gap-x-8 gap-y-2 px-6">
            {tabConfig.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-4 px-1 border-b-2 font-medium text-sm flex items-center space-x-2 transition-colors ${
                    activeTab === tab.id
                      ? "border-purple-500 text-purple-600"
                      : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Tab Content */}
        <div className="p-6">
          {loadError && (
            <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">
              {t("settings.load_failed")}: {loadError}
            </div>
          )}
          {saveError && (
            <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">
              {t("settings.save_failed")}: {saveError}
            </div>
          )}

          {(defaultSettingsData as any)[activeTab] ? (
            <>
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                {(defaultSettingsData as any)[activeTab].map((field: any) => (
                  <div
                    key={field.id}
                    className={`space-y-2 ${field.type === "salon-hours" || field.type === "textarea" ? "sm:col-span-2" : ""}`}
                  >
                    <label className="block text-sm font-medium text-gray-700">
                      {field.labelKey ? t(field.labelKey) : field.label}
                    </label>
                    {field.descriptionKey && (
                      <p className="text-xs text-gray-500">{t(field.descriptionKey)}</p>
                    )}
                    {renderInput(field)}
                    {field.id === "timezone" && canAccessAdminSettings && (
                      <CanaryTimezoneHint
                        timezone={settings.timezone}
                        address={address}
                        onApply={(tz) => handleFieldChange("timezone", tz)}
                      />
                    )}
                  </div>
                ))}
              </div>
              {(TAB_LINKS[activeTab] ?? []).map((link) => (
                <p
                  key={link.href}
                  className="mt-6 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-600"
                >
                  <RichText
                    text={t(link.textKey)}
                    marks={{
                      a: (content) => (
                        <Link href={link.href} className="font-medium text-purple-600 hover:text-purple-700">
                          {content}
                        </Link>
                      ),
                    }}
                  />
                </p>
              ))}
            </>
          ) : (
            <div className="text-center py-8">
              <p className="text-gray-500">{t("settings.tabEmpty")}</p>
            </div>
          )}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end sm:space-x-3 mt-8 pt-6 border-t border-gray-200">
            <button
              onClick={handleCancel}
              className="px-6 py-2 text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
            >
              {t("common.cancel")}
            </button>
            <button
              onClick={() => void handleSubmit()}
              disabled={loading || !!loadError || !canAccessAdminSettings}
              className="px-6 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center space-x-2"
            >
              {loading ? (
                <>
                  <div className="animate-spin w-4 h-4 border-2 border-white border-t-transparent rounded-full" />
                  <span>{t("common.saving")}</span>
                </>
              ) : success ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>{t("settings.settings_updated")}</span>
                </>
              ) : (
                <span>{t("settings.save_changes")}</span>
              )}
            </button>
          </div>
        </div>
      </div>
      <HoursConflictDialog
        conflicts={hoursConflicts}
        saving={loading}
        onCancel={() => setHoursConflicts(null)}
        onConfirm={() => void handleSubmit(true)}
      />
    </div>
  );
}
