"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Megaphone } from "lucide-react";
import apiClient, { MarketingConsentState } from "@/lib/api";
import { useToast } from "@/components/ui/use-toast";
import { translatorFor, type TextParams } from "@/lib/translate";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale } from "@/lib/salon-money";

type Translate = (key: string, params?: TextParams) => string;

function when(state: MarketingConsentState, locale: string) {
  return state.decidedAt ? new Date(state.decidedAt).toLocaleDateString(locale) : "";
}

/** Where a recorded choice was made, as the end of a sentence. */
export function choiceOrigin(source: string | null | undefined, t: Translate = translatorFor("es")): string {
  if (source === "booking") return t("clients.marketing.origin.booking");
  if (source === "widget") return t("clients.marketing.origin.widget");
  if (source === "salon") return t("clients.marketing.origin.salon");
  return "";
}

function describe(state: MarketingConsentState, channel: "email" | "whatsapp", t: Translate, locale: string) {
  const date = when(state, locale);
  const origin = choiceOrigin(state.source, t);
  if (state.status === "granted") return t("clients.marketing.accepts", { date, origin });
  if (state.status === "refused") return t("clients.marketing.refuses", { date, origin });
  return channel === "email" ? t("clients.marketing.undecidedEmail") : t("clients.marketing.undecidedWhatsapp");
}

/**
 * The client's choices about promotions, in their file. The salon can write
 * down a WhatsApp opt-in the client gave in person (the record says the
 * salon wrote it), and that she does not want promotions by email -- only
 * that: an acceptance of email promotions is never the salon's to record.
 * Clients have no account, so this is where a "no" told to the salon goes.
 */
export function ClientMarketingCard({ clientId }: { clientId: string }) {
  const { toast } = useToast();
  const t = useTranslations();
  const dateLocale = useSalonDateLocale();
  const [data, setData] = useState<{ email: MarketingConsentState; whatsapp: MarketingConsentState } | null>(null);
  const [hidden, setHidden] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await apiClient.getClientMarketingConsent(clientId));
    } catch {
      setHidden(true);
    }
  }, [clientId]);

  useEffect(() => {
    load();
  }, [load]);

  async function refuseEmail() {
    setBusy(true);
    try {
      const email = await apiClient.recordClientEmailMarketingRefusal(clientId);
      setData((d) => (d ? { ...d, email } : d));
      toast({ title: t("clients.marketing.recordedEmailRefusal") });
    } catch (err: any) {
      toast({ title: t("clients.marketing.saveFailed"), description: err?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  async function record(accepts: boolean) {
    setBusy(true);
    try {
      const whatsapp = await apiClient.setClientWhatsAppMarketingConsent(clientId, accepts, accepts && confirmed);
      setData((d) => (d ? { ...d, whatsapp } : d));
      setConfirming(false);
      setConfirmed(false);
      toast({
        title: accepts ? t("clients.marketing.recordedWhatsappAccept") : t("clients.marketing.recordedWhatsappRefusal"),
      });
    } catch (err: any) {
      toast({ title: t("clients.marketing.saveFailed"), description: err?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  if (hidden) return null;

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
        <Megaphone className="h-4 w-4 text-purple-600" /> {t("clients.marketing.title")}
      </h2>
      {!data ? (
        <Loader2 className="mt-3 h-4 w-4 animate-spin text-gray-400" />
      ) : (
        <dl className="mt-3 space-y-3 text-sm">
          <div>
            <dt className="font-medium text-gray-700">{t("clients.marketing.byEmail")}</dt>
            <dd className="text-gray-600">{describe(data.email, "email", t, dateLocale)}</dd>
            {data.email.status !== "refused" && (
              <button
                type="button"
                disabled={busy}
                onClick={refuseEmail}
                className="mt-2 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                {t("clients.marketing.recordRefusal")}
              </button>
            )}
          </div>
          <div>
            <dt className="font-medium text-gray-700">{t("clients.marketing.byWhatsapp")}</dt>
            <dd className="text-gray-600">{describe(data.whatsapp, "whatsapp", t, dateLocale)}</dd>
            {data.whatsapp.status !== "granted" && !confirming && (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="mt-2 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
              >
                {t("clients.marketing.recordAccept")}
              </button>
            )}
            {data.whatsapp.status === "granted" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => record(false)}
                className="mt-2 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
              >
                {t("clients.marketing.recordNoLonger")}
              </button>
            )}
            {confirming && (
              <div className="mt-2 space-y-2 rounded-lg bg-gray-50 p-3">
                <label className="flex items-start gap-2 text-xs text-gray-700">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    {t("clients.marketing.whatsappConfirm")}
                  </span>
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!confirmed || busy}
                    onClick={() => record(true)}
                    className="rounded-md bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50"
                  >
                    {t("common.save")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirming(false);
                      setConfirmed(false);
                    }}
                    className="rounded-md border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-white"
                  >
                    {t("common.cancel")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </dl>
      )}
    </section>
  );
}
