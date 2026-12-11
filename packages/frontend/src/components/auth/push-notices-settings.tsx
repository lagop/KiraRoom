"use client";

import { useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import { getCurrentUser } from "@/lib/utils";
import { supportTab } from "@/lib/auth-storage";
import { useToast } from "@/components/ui/use-toast";
import { useTranslations } from "@/lib/use-translation";
import {
  browserTraits,
  DEFAULT_PUSH_PREFERENCES,
  deviceLabelOf,
  getPushConfig,
  loadThisDevice,
  PUSH_EVENTS,
  pushSupport,
  PushPermissionError,
  sendTestToThisDevice,
  turnOffThisDevice,
  turnOnThisDevice,
  updateThisDevice,
  type PushDevice,
  type PushEvent,
  type PushPreferences,
  type PushSupport,
} from "@/lib/push-notices";

const checkbox = "mt-1 h-4 w-4 rounded border-gray-300 text-purple-600 focus:ring-purple-500";

/**
 * «Avisos en este dispositivo»: a notice on this phone or computer (web push)
 * for each new booking, cancellation and change of time. Per device, off
 * until the person turns it on; then her own appointments, all three events,
 * without the client's name. Owner and admins may ask for the whole salon's.
 * Hidden when the server has no push keys, and during a support session.
 */
export function PushNoticesSettings() {
  const t = useTranslations();
  const { toast } = useToast();
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [manager, setManager] = useState(false);
  const [device, setDevice] = useState<PushDevice | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");

  // Read after mount: the token is in browser storage (render-time-user.spec).
  useEffect(() => {
    if (supportTab()) return;
    const role = getCurrentUser()?.role;
    setManager(role === "owner" || role === "admin");
    let alive = true;
    getPushConfig()
      .then(async (config) => {
        if (!alive || !config?.enabled || !config.publicKey) return;
        const traits = browserTraits();
        setLabel(deviceLabelOf(traits.userAgent, traits.platform, traits.maxTouchPoints));
        const state = pushSupport(traits);
        if (state === "ready") {
          const current = await loadThisDevice().catch(() => null);
          if (alive) setDevice(current);
        }
        if (!alive) return;
        setPublicKey(config.publicKey);
        setSupport(state);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (!publicKey || !support) return null;

  const failed = (err: unknown) =>
    toast({
      title: t("pushNotices.save_failed"),
      description: err instanceof Error ? err.message : undefined,
      variant: "destructive",
    });

  const turnOn = async () => {
    setBusy(true);
    setDismissed(false);
    try {
      setDevice(await turnOnThisDevice(publicKey, DEFAULT_PUSH_PREFERENCES));
      toast({ title: t("pushNotices.turned_on") });
    } catch (err) {
      if (err instanceof PushPermissionError) {
        if (err.permission === "denied") setSupport("denied");
        else setDismissed(true);
      } else {
        failed(err);
      }
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    try {
      await turnOffThisDevice();
      setDevice(null);
      toast({ title: t("pushNotices.turned_off") });
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const save = async (next: PushPreferences) => {
    if (next.events.length === 0) {
      toast({ title: t("pushNotices.pick_one"), variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      setDevice(await updateThisDevice(next));
      toast({ title: t("pushNotices.saved") });
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const toggleEvent = (event: PushEvent) => {
    if (!device) return;
    const events = device.events.includes(event)
      ? device.events.filter((e) => e !== event)
      : PUSH_EVENTS.filter((e) => e === event || device.events.includes(e));
    void save({ ...device, events });
  };

  const test = async () => {
    setBusy(true);
    try {
      const sent = await sendTestToThisDevice();
      toast(sent ? { title: t("pushNotices.test_sent") } : { title: t("pushNotices.test_failed"), variant: "destructive" });
    } catch (err) {
      toast({
        title: t("pushNotices.test_failed"),
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section id="avisos" className="bg-white rounded-xl border border-gray-200 p-6 max-w-2xl space-y-4">
      <div className="flex items-start gap-3">
        <Smartphone className="w-6 h-6 text-gray-400 shrink-0" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-gray-900">{t("pushNotices.title")}</h2>
          <p className="text-sm text-gray-600">{t("pushNotices.body")}</p>
        </div>
      </div>

      {support === "ios-home-screen" && <p className="text-sm text-gray-700">{t("pushNotices.ios")}</p>}
      {support === "unsupported" && <p className="text-sm text-gray-700">{t("pushNotices.unsupported")}</p>}
      {support === "denied" && <p className="text-sm text-amber-800 bg-amber-50 rounded-lg p-3">{t("pushNotices.denied")}</p>}

      {support === "ready" && (
        <>
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              className={checkbox}
              checked={!!device}
              disabled={busy}
              onChange={() => void (device ? turnOff() : turnOn())}
            />
            <span>
              <span className="block text-sm font-medium text-gray-900">{t("pushNotices.toggle")}</span>
              <span className="block text-sm text-gray-500">
                {device ? t("pushNotices.on_hint", { device: device.deviceLabel || label }) : t("pushNotices.off_hint")}
              </span>
            </span>
          </label>
          {dismissed && <p className="text-sm text-amber-800">{t("pushNotices.dismissed")}</p>}

          {device && (
            <div className="space-y-4 pl-7">
              <fieldset>
                <legend className="text-sm font-semibold text-gray-900 mb-2">{t("pushNotices.events_title")}</legend>
                <div className="space-y-2">
                  {PUSH_EVENTS.map((event) => (
                    <label key={event} className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        className={checkbox}
                        checked={device.events.includes(event)}
                        disabled={busy}
                        onChange={() => toggleEvent(event)}
                      />
                      <span className="text-sm text-gray-700">{t(`pushNotices.event_${event}`)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {manager && (
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    className={checkbox}
                    checked={device.salonWide}
                    disabled={busy}
                    onChange={() => void save({ ...device, salonWide: !device.salonWide })}
                  />
                  <span>
                    <span className="block text-sm text-gray-700">{t("pushNotices.salon_wide")}</span>
                    <span className="block text-sm text-gray-500">{t("pushNotices.salon_wide_hint")}</span>
                  </span>
                </label>
              )}

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  className={checkbox}
                  checked={device.showDetails}
                  disabled={busy}
                  onChange={() => void save({ ...device, showDetails: !device.showDetails })}
                />
                <span>
                  <span className="block text-sm text-gray-700">{t("pushNotices.show_details")}</span>
                  <span className="block text-sm text-gray-500">{t("pushNotices.show_details_hint")}</span>
                </span>
              </label>

              <button
                type="button"
                onClick={() => void test()}
                disabled={busy}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                {t("pushNotices.test")}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
