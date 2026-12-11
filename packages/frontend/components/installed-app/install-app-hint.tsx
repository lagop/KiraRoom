"use client";

import { useEffect, useState } from "react";
import { Download, Share, Smartphone, X } from "lucide-react";
import { useTranslations } from "@/lib/use-translation";
import {
  INSTALL_HINT_DISMISSED_KEY,
  installHintKind,
  installPlatformOf,
  isMobileUserAgent,
} from "@/lib/installed-app";
import { useInstallPrompt, useStandaloneApp } from "@/lib/use-installed-app";

/**
 * «Instala KiraRoom en tu móvil»: a small hint on phones, above the page. On
 * Android/Chrome a button opens the browser's own install dialog; on an
 * iPhone, whose Safari has none, it gives the two steps. Never in the
 * installed app itself; closed once, it stays closed on this device.
 */
export function InstallAppHint() {
  const t = useTranslations();
  const standalone = useStandaloneApp();
  const { canPrompt, install } = useInstallPrompt();
  // Read after mount: the server knows neither the device nor localStorage.
  const [device, setDevice] = useState<{ mobile: boolean; platform: ReturnType<typeof installPlatformOf> } | null>(null);
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    const ua = navigator.userAgent;
    const touch = navigator.maxTouchPoints ?? 0;
    setDevice({ mobile: isMobileUserAgent(ua, touch), platform: installPlatformOf(ua, touch) });
    try {
      setDismissed(localStorage.getItem(INSTALL_HINT_DISMISSED_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  if (!device) return null;
  const kind = installHintKind({ standalone, dismissed, canPrompt, ...device });
  if (!kind) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(INSTALL_HINT_DISMISSED_KEY, "1");
    } catch {
      // Private mode: closed for this visit only.
    }
  };

  return (
    <div
      role="region"
      aria-label={t("installApp.title")}
      className="md:hidden mx-4 mt-3 flex items-start gap-3 rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm text-violet-900"
    >
      <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-violet-600" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t("installApp.title")}</p>
        {kind === "prompt" ? (
          <>
            <p className="mt-0.5 text-violet-800">{t("installApp.android_text")}</p>
            <button
              type="button"
              onClick={async () => {
                if ((await install()) === "accepted") dismiss();
              }}
              className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 font-medium text-white hover:bg-violet-700"
            >
              <Download className="h-4 w-4" aria-hidden />
              {t("installApp.install")}
            </button>
          </>
        ) : (
          <p className="mt-0.5 text-violet-800">
            {t("installApp.ios_before")} <Share className="inline h-4 w-4 align-text-bottom" aria-hidden />{" "}
            <strong>{t("installApp.ios_share")}</strong> → <strong>{t("installApp.ios_add")}</strong>.
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("installApp.dismiss")}
        title={t("installApp.dismiss")}
        className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-violet-700 hover:bg-violet-100"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
