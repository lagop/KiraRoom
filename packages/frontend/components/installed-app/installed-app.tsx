"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Sparkles } from "lucide-react";
import { useTranslations } from "@/lib/use-translation";
import { APP_HOME_PATH } from "@/lib/installed-app";
import { useStandaloneApp } from "@/lib/use-installed-app";
import { InstalledAppHead } from "./installed-app-head";
import { InstallAppHint } from "./install-app-hint";

/**
 * The installed app opens at the Copilot, whose «Panel» leads to the full
 * panel; this brings it back from any other page.
 */
function BackToCopilot() {
  const t = useTranslations();
  const standalone = useStandaloneApp();
  const pathname = usePathname() ?? "";
  if (!standalone || pathname.startsWith(APP_HOME_PATH)) return null;
  return (
    <Link
      href={APP_HOME_PATH}
      className="fixed right-4 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] z-30 inline-flex h-12 items-center gap-2 rounded-full bg-violet-600 px-5 text-sm font-medium text-white shadow-lg hover:bg-violet-700"
    >
      <Sparkles className="h-4 w-4" aria-hidden />
      {t("copilotMobile.back_to_copilot")}
    </Link>
  );
}

/**
 * The panel as an app on the phone: installable (manifest, iPhone tags), the
 * «Instala KiraRoom en tu móvil» hint, and in the installed app the way back
 * to the Copilot.
 */
export function InstalledApp() {
  return (
    <>
      <InstalledAppHead />
      <InstallAppHint />
      <BackToCopilot />
    </>
  );
}
