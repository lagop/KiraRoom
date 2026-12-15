"use client";

import { useEffect, useState } from "react";
import { LogOut } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale } from "@/lib/salon-money";
import { type DeviceSession, deviceName, endMemberSessions, lastUsedText, listMemberSessions } from "@/lib/device-sessions";

/**
 * «Cerrar sesión en sus dispositivos», on a team member's card (with her
 * panel access): the devices she is signed in on and, for the salon's
 * management, signing her out of all of them at once (a lost phone, a shared
 * computer). Her access stays: she signs in again with her password.
 */
export function MemberSessions({ professionalId, name }: { professionalId: string; name: string }) {
  const t = useTranslations();
  const dateLocale = useSalonDateLocale();
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    listMemberSessions(professionalId)
      .then(setSessions)
      .catch(() => setSessions(null));
  }, [professionalId]);

  if (!sessions) return null;

  const endAll = async () => {
    setBusy(true);
    try {
      const { ended } = await endMemberSessions(professionalId);
      setSessions([]);
      setMessage(t(ended === 1 ? "deviceSessions.member_ended_one" : "deviceSessions.member_ended_many", { count: ended }));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t("deviceSessions.end_failed"));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <div className="mt-2 text-xs text-gray-600" data-testid="member-sessions">
      {sessions.length === 0 ? (
        <p>{message || t("deviceSessions.member_none")}</p>
      ) : (
        <>
          <p>
            {t("deviceSessions.member_signed_in")}{" "}
            {sessions
              .map((s) => `${deviceName(s)} (${lastUsedText(s.lastUsedAt, undefined, dateLocale).toLowerCase()})`)
              .join(", ")}
          </p>
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={busy}
            className="mt-1.5 inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-sm text-red-700 hover:bg-gray-50"
          >
            <LogOut className="h-4 w-4" aria-hidden /> {t("deviceSessions.member_sign_out")}
          </button>
        </>
      )}
      <ConfirmDialog
        open={confirming}
        title={t("deviceSessions.member_confirm_title", { name })}
        description={t("deviceSessions.member_confirm_body")}
        confirmLabel={t("deviceSessions.member_sign_out")}
        cancelLabel={t("common.cancel")}
        destructive
        loading={busy}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void endAll()}
      />
    </div>
  );
}
