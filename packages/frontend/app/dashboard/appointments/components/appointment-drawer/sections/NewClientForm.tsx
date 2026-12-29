import React, { useState } from "react";
import { useToast } from "@/components/ui/use-toast";
import { MarketingRefusalCheckbox, recordNewClientRefusal } from "@/components/marketing/marketing-refusal-checkbox";
import apiClient, { ApiError, type Client } from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useTranslations } from "@/lib/use-translation";
import { newClientFromSearch, serverMessage } from "../../appointment-drawer.utils";
import type { CatalogClient } from "../hooks/useAppointmentCatalog";

/**
 * A client who is not on file yet, added without leaving "Nueva cita": the
 * drawer only offered the ones already there, and whoever answered the
 * phone had to drop the booking, go to Clientas and start again.
 */
export function NewClientForm({
  search,
  onCreated,
  onCancel,
}: {
  /** What was being looked for: a name, or a phone number. */
  search: string;
  onCreated: (client: CatalogClient, created: Client) => void;
  onCancel: () => void;
}) {
  const t = useTranslations();
  const { toast } = useToast();
  const [form, setForm] = useState(() => newClientFromSearch(search));
  const [refuses, setRefuses] = useState(false);
  const [saving, setSaving] = useState(false);

  // The phone is another client's: the server's message, asked about first.
  const [samePhone, setSamePhone] = useState<string | null>(null);

  const save = async (allowSamePhone = false) => {
    setSaving(true);
    try {
      const created = await apiClient.createClient({
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        phone: form.phone.trim() || undefined,
        email: form.email.trim() || undefined,
        ...(allowSamePhone ? { allowSamePhone } : {}),
      });
      setSamePhone(null);
      if (refuses && !(await recordNewClientRefusal(created.id))) {
        toast({
          title: t("clients.marketingRefusalFailed"),
          description: t("clients.marketingRefusalFailedHint"),
          variant: "destructive",
        });
      }
      onCreated({
        id: created.id,
        name: `${created.firstName} ${created.lastName}`,
        email: created.email ?? undefined,
        phone: created.phone ?? undefined,
      }, created);
    } catch (error) {
      if (error instanceof ApiError && error.code === "CLIENT_PHONE_EXISTS") {
        setSamePhone(error.message);
        return;
      }
      setSamePhone(null);
      toast({ title: t("clients.failed_to_create"), description: serverMessage(error), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const field = (key: "firstName" | "lastName" | "phone" | "email", label: string, type = "text") => (
    <label className="block text-sm font-medium text-gray-700">
      {label}
      <input
        type={type}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
      />
    </label>
  );

  // What the button is waiting for, said rather than left greyed out.
  const missing = !form.firstName.trim()
    ? !form.lastName.trim()
      ? "newClientMissingBoth"
      : "newClientMissingFirstName"
    : !form.lastName.trim()
      ? "newClientMissingLastName"
      : null;

  return (
    <div data-test="new-client-form" className="mt-4 space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {field("firstName", t("clients.first_name"))}
        {field("lastName", t("clients.last_name"))}
        {field("phone", t("clients.phone"), "tel")}
        {field("email", t("clients.email"), "email")}
      </div>
      <MarketingRefusalCheckbox id="new-appointment-client-marketing" checked={refuses} onChange={setRefuses} />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => save()}
          disabled={saving || !!missing}
          aria-describedby={missing ? "new-client-missing" : undefined}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {t("clients.add_client")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="rounded-lg px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100"
        >
          {t("clients.cancel")}
        </button>
      </div>
      {missing && (
        <p id="new-client-missing" className="text-sm text-gray-600">
          {t(`appointments.drawer.${missing}`)}
        </p>
      )}
      <ConfirmDialog
        open={samePhone !== null}
        title={t("clients.same_phone_title")}
        description={`${samePhone ?? ""} ${t("clients.same_phone_desc")}`}
        confirmLabel={t("clients.same_phone_confirm")}
        cancelLabel={t("clients.cancel")}
        loading={saving}
        onCancel={() => setSamePhone(null)}
        onConfirm={() => save(true)}
      />
    </div>
  );
}
