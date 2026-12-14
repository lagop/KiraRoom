"use client";

import { ChangePasswordForm } from "@/src/components/auth/change-password-form";
import { TwoFactorSettings } from "@/src/components/auth/two-factor-settings";
import { DeviceSessionsSettings } from "@/src/components/auth/device-sessions-settings";
import { BookingAlertsSettings } from "@/src/components/auth/booking-alerts-settings";
import { PushNoticesSettings } from "@/src/components/auth/push-notices-settings";
import { DeleteSalonSettings } from "@/src/components/auth/delete-salon-settings";
import { SupportAccessSettings } from "@/src/components/auth/support-access-settings";
import { useTranslations } from "@/lib/use-translation";

/**
 * The signed-in user's own account: their password, two-step verification
 * and, for owners and admins, their booking emails; the owner can also
 * delete the salon, and choose whether KiraRoom support may enter the panel.
 */
export default function SecurityPage() {
  const t = useTranslations();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t("settings.security.title")}</h1>
        <p className="text-gray-500 mt-1">{t("settings.security.intro")}</p>
      </div>
      <ChangePasswordForm />
      <TwoFactorSettings />
      <DeviceSessionsSettings />
      <BookingAlertsSettings />
      <PushNoticesSettings />
      <SupportAccessSettings />
      <DeleteSalonSettings />
    </div>
  );
}
