"use client";

import { useCallback, useEffect, useState } from "react";
import { Laptop, Loader2, Smartphone } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/use-toast";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale } from "@/lib/salon-money";
import { supportTab } from "@/lib/auth-storage";
import { signOut } from "@/lib/sign-out";
import {
  type DeviceSession,
  deviceName,
  endMySession,
  lastUsedText,
  listMySessions,
  sortSessions,
} from "@/lib/device-sessions";

/**
 * «Tus dispositivos»: where this account is signed in (the phone's app, each
 * browser), when each was last used, and «Cerrar sesión» on any of them (a
 * lost phone, a shared computer). This device is marked; signing it out is
 * the normal sign-out. Not shown in a support session (the server refuses
 * it too).
 */
export function DeviceSessionsSettings() {
  const t = useTranslations();
  const dateLocale = useSalonDateLocale();
  const { toast } = useToast();
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null);
  const [error, setError] = useState("");
  const [ending, setEnding] = useState<DeviceSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);

  const load = useCallback(() => {
    listMySessions()
      .then((list) => {
        setSessions(sortSessions(list));
        setError("");
      })
      .catch((e) => setError(e instanceof Error ? e.message : t("deviceSessions.load_failed")));
  }, [t]);

  useEffect(() => {
    // Read after mount: a support session's tab is in browser storage.
    if (supportTab()) {
      setHidden(true);
      return;
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (hidden) return null;

  const end = async () => {
    if (!ending) return;
    setBusy(true);
    try {
      if (ending.current) {
        await signOut();
        return;
      }
      await endMySession(ending.id);
      toast({ title: t("deviceSessions.ended", { device: deviceName(ending) }) });
      load();
    } catch (e) {
      toast({
        title: t("deviceSessions.end_failed"),
        description: e instanceof Error ? e.message : undefined,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
      setEnding(null);
    }
  };

  return (
    <section id="dispositivos" className="bg-white rounded-xl border border-gray-200 p-6 max-w-2xl space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">{t("deviceSessions.title")}</h2>
        <p className="text-sm text-gray-600">{t("deviceSessions.body")}</p>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {!sessions && !error && <Loader2 className="h-5 w-5 animate-spin text-gray-400" aria-label={t("common.loading")} />}
      {sessions && sessions.length === 0 && <p className="text-sm text-gray-500">{t("deviceSessions.empty")}</p>}

      {sessions && sessions.length > 0 && (
        <ul className="divide-y divide-gray-100 border-y border-gray-100" data-testid="device-sessions">
          {sessions.map((s) => {
            const Icon = s.app || /iPhone|Android|iPad/.test(s.deviceLabel ?? "") ? Smartphone : Laptop;
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-3 py-3">
                <Icon className="h-5 w-5 shrink-0 text-gray-400" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900">
                    {deviceName(s)}
                    {s.current && (
                      <span className="ml-2 inline-flex rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">
                        {t("deviceSessions.this_device")}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-gray-500">
                    {s.app ? t("deviceSessions.kind_app") : t("deviceSessions.kind_browser")} ·{" "}
                    {t("deviceSessions.last_used", { when: lastUsedText(s.lastUsedAt, new Date(), dateLocale) })}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEnding(s)}
                  className="min-h-[40px] rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50"
                >
                  {t("deviceSessions.sign_out")}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={ending !== null}
        title={
          ending?.current
            ? t("deviceSessions.confirm_current_title")
            : t("deviceSessions.confirm_title", { device: ending ? deviceName(ending) : "" })
        }
        description={ending?.current ? t("deviceSessions.confirm_current_body") : t("deviceSessions.confirm_body")}
        confirmLabel={t("deviceSessions.sign_out")}
        cancelLabel={t("common.cancel")}
        destructive
        loading={busy}
        onCancel={() => setEnding(null)}
        onConfirm={() => void end()}
      />
    </section>
  );
}
