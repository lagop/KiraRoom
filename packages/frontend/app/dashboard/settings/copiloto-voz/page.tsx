"use client";

import { useEffect, useState } from "react";
import type { VoiceStatus } from "@kira/shared";
import { packPrice } from "@/lib/email-campaigns";
import { formatDay } from "@/lib/voice/usage-format";
import { VoiceSiriKeys } from "@/components/voice/voice-siri-keys";
import { VoiceThisDevice } from "@/components/voice/voice-this-device";
import { useToast } from "@/components/ui/use-toast";
import apiClient from "@/lib/api";
import { supportTab } from "@/lib/auth-storage";
import { useSalonDateLocale } from "@/lib/salon-money";
import { useTranslations } from "@/lib/use-translation";

/** «Copiloto por voz»: the month's orders, how this device speaks and listens, and the Siri shortcut. */
export default function VoiceSettingsPage() {
  const t = useTranslations();
  const { toast } = useToast();
  const dateLocale = useSalonDateLocale();
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [support, setSupport] = useState(false);
  const [buying, setBuying] = useState(false);
  const [bought, setBought] = useState(false);

  useEffect(() => {
    setSupport(!!supportTab());
    setBought(new URLSearchParams(window.location.search).get("bono") === "ok");
    apiClient
      .getVoiceStatus()
      .then(setStatus)
      .catch(() => setFailed(true));
  }, []);

  const buy = async () => {
    setBuying(true);
    try {
      window.location.href = (await apiClient.buyVoicePack()).url;
    } catch (err) {
      toast({ title: t("voice.usage.buyFailed"), description: (err as Error)?.message, variant: "destructive" });
      setBuying(false);
    }
  };

  const usage = status?.usage;
  const share = usage ? Math.min(100, Math.round((usage.used / usage.monthly) * 100)) : 0;
  const count = (n: number) => n.toLocaleString(dateLocale);

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t("voice.settings.title")}</h1>
        <p className="text-gray-500 mt-1">{t("voice.settings.intro")}</p>
      </div>

      {failed && <p className="text-sm text-red-700">{t("voice.settings.loadFailed")}</p>}
      {status && status.access !== "ready" && (
        <p className="bg-white rounded-xl border border-gray-200 p-6 text-sm text-gray-700">{t(`voice.access.${status.access}`)}</p>
      )}

      {usage && (
        <section className="bg-white rounded-xl border border-gray-200 p-6 space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">{t("voice.usage.title")}</h2>
          {bought && <p className="text-sm text-green-800 bg-green-50 rounded-lg p-3">{t("voice.usage.bought")}</p>}
          <p className="text-sm text-gray-700">
            {t("voice.usage.month", {
              used: count(usage.used),
              monthly: count(usage.monthly),
              day: formatDay(usage.resetsOn, dateLocale),
            })}
          </p>
          <div
            role="progressbar"
            aria-label={t("voice.usage.title")}
            aria-valuenow={share}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 rounded bg-gray-200 overflow-hidden"
          >
            <div className={`h-full ${usage.warn ? "bg-amber-500" : "bg-purple-600"}`} style={{ width: `${share}%` }} />
          </div>
          {usage.packRemaining > 0 && (
            <p className="text-sm text-gray-700">{t("voice.usage.pack", { left: count(usage.packRemaining) })}</p>
          )}
          {usage.remaining === 0 && <p className="text-sm text-amber-800">{t("voice.usage.spent")}</p>}
          {usage.pack && status?.canBuyPack && !support && (
            <button
              type="button"
              onClick={() => void buy()}
              disabled={buying}
              className="min-h-[44px] px-4 text-sm font-medium rounded-lg bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-50"
            >
              {t("voice.usage.buy", {
                orders: count(usage.pack.orders),
                price: packPrice(usage.pack.priceCents),
              })}
            </button>
          )}
        </section>
      )}

      {status && (status.access === "ready" || status.access === "no_addon") && !support && (
        <VoiceThisDevice canTalk={status.access === "ready"} />
      )}
      {status?.access === "ready" && !support && <VoiceSiriKeys />}
    </div>
  );
}
