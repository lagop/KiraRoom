"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, Loader2 } from "lucide-react";
import apiClient, { ClientNoticesState, NoticeChannel } from "@/lib/api";
import { useToast } from "@/components/ui/use-toast";
import { choiceOrigin } from "@/components/marketing/client-marketing-card";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale } from "@/lib/salon-money";

const CHANNELS: Array<{ key: NoticeChannel; label: string }> = [
  { key: "email", label: "Email" },
  { key: "sms", label: "SMS" },
  { key: "whatsapp", label: "WhatsApp" },
];

/** Why a channel cannot be used for her today, if it cannot. */
function unavailable(state: ClientNoticesState, channel: NoticeChannel, t: (key: string) => string): string | null {
  if (channel === "email" && !state.contact.email) return t("clients.notices.noEmail");
  if (channel !== "email" && !state.contact.phone) return t("clients.notices.noPhone");
  if (channel === "sms" && !state.available.sms) return t("clients.notices.smsOff");
  if (channel === "whatsapp" && !state.available.whatsapp) return t("clients.notices.connectWhatsapp");
  return null;
}

/**
 * How the client gets the notices of her appointments (confirmation,
 * changes, reminders), on her file. Clients have no account to choose it
 * themselves, so the team sets it here. WhatsApp is on only when she asks
 * for it (the box when booking online, or telling the salon): turning it on
 * here asks the team member to confirm she did, and the record says who.
 */
export function ClientNoticesCard({ clientId }: { clientId: string }) {
  const { toast } = useToast();
  const t = useTranslations();
  const dateLocale = useSalonDateLocale();
  const [state, setState] = useState<ClientNoticesState | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState<NoticeChannel | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [asked, setAsked] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await apiClient.getClientNotices(clientId));
    } catch {
      setHidden(true);
    }
  }, [clientId]);

  useEffect(() => {
    load();
  }, [load]);

  async function save(channel: NoticeChannel, on: boolean, clientAsked = false) {
    setBusy(channel);
    try {
      setState(await apiClient.setClientNotices(clientId, { [channel]: on, ...(clientAsked ? { clientAsked } : {}) }));
      setConfirming(false);
      setAsked(false);
      const name = CHANNELS.find((c) => c.key === channel)?.label ?? channel;
      toast({ title: on ? t("clients.notices.turnedOn", { name }) : t("clients.notices.turnedOff", { name }) });
    } catch (err: any) {
      toast({ title: t("clients.notices.saveFailed"), description: err?.message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  if (hidden) return null;

  const request = state?.whatsappRequest;

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
        <BellRing className="h-4 w-4 text-purple-600" /> {t("clients.notices.title")}
      </h2>
      <p className="mt-1 text-sm text-gray-500">
        {t("clients.notices.intro")}
      </p>
      {!state ? (
        <Loader2 className="mt-3 h-4 w-4 animate-spin text-gray-400" />
      ) : (
        <ul className="mt-4 space-y-3 text-sm">
          {CHANNELS.map(({ key, label }) => {
            const on = state.channels[key];
            const why = unavailable(state, key, t);
            return (
              <li key={key} className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-gray-700">{label}</span>
                  <div className="flex items-center gap-2">
                    <span className={on ? "text-green-700" : "text-gray-500"}>{on ? t("clients.notices.on") : t("clients.notices.off")}</span>
                    {on ? (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => save(key, false)}
                        className="rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                      >
                        {busy === key ? <Loader2 className="h-3 w-3 animate-spin" /> : t("clients.notices.turnOff")}
                      </button>
                    ) : key === "whatsapp" ? (
                      !why &&
                      !confirming && (
                        <button
                          type="button"
                          onClick={() => setConfirming(true)}
                          className="rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                        >
                          {t("clients.notices.turnOn")}
                        </button>
                      )
                    ) : (
                      !why && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => save(key, true)}
                          className="rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                        >
                          {busy === key ? <Loader2 className="h-3 w-3 animate-spin" /> : t("clients.notices.turnOn")}
                        </button>
                      )
                    )}
                  </div>
                </div>
                {why && <p className="text-xs text-gray-500">{why}</p>}
                {key === "whatsapp" && request && request.status !== "none" && (
                  <p className="text-xs text-gray-500">
                    {t(
                      request.status === "granted"
                        ? request.decidedAt
                          ? "clients.notices.askedOn"
                          : "clients.notices.asked"
                        : request.decidedAt
                          ? "clients.notices.stoppedOn"
                          : "clients.notices.stopped",
                      {
                        date: request.decidedAt ? new Date(request.decidedAt).toLocaleDateString(dateLocale) : "",
                        origin: choiceOrigin(request.source, t),
                      },
                    )}
                  </p>
                )}
                {key === "whatsapp" && confirming && (
                  <div className="mt-1 space-y-2 rounded-lg bg-gray-50 p-3">
                    <label className="flex items-start gap-2 text-xs text-gray-700">
                      <input
                        type="checkbox"
                        checked={asked}
                        onChange={(e) => setAsked(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        {t("clients.notices.whatsappConfirm")}
                      </span>
                    </label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={!asked || busy !== null}
                        onClick={() => save("whatsapp", true, true)}
                        className="rounded-md bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50"
                      >
                        {t("common.save")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirming(false);
                          setAsked(false);
                        }}
                        className="rounded-md border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-white"
                      >
                        {t("common.cancel")}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
