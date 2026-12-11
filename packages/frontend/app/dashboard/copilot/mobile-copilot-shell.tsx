"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LayoutGrid } from "lucide-react";
import { useTranslations } from "@/lib/use-translation";
import { VerifactuBanner } from "@/components/verifactu/verifactu-banner";
import { CopilotPanel } from "./copilot-panel";

/**
 * Where the dashboard's page area starts (below its header and banners), in
 * px from the top of the window, kept up to date as banners come and go.
 */
function usePageTop(enabled: boolean): number | null {
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const main = document.querySelector("main");
    const parent = main?.parentElement;
    if (!main || !parent) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        setTop(Math.max(0, Math.round(main.getBoundingClientRect().top + window.scrollY))),
      );
    };
    // The header and banners above the page (the email one shows up after a
    // fetch, inside a column whose own size does not change): each is watched,
    // and so are banners that come and go.
    const resized = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    const watchAbove = () => {
      resized?.disconnect();
      for (const el of Array.from(parent.children)) if (el !== main) resized?.observe(el);
      measure();
    };
    const added = new MutationObserver(watchAbove);
    added.observe(parent, { childList: true });
    watchAbove();
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      resized?.disconnect();
      added.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [enabled]);
  return top;
}

/**
 * The Copilot as a chat on the phone: full height, the input pinned to the
 * bottom (above the home bar), the quick questions one tap away.
 *
 * - In a phone's browser it fills the page below the panel's header, which
 *   stays (its menu reaches the rest of the panel).
 * - In the installed app (standalone) it covers the whole screen with its own
 *   slim top bar instead of the panel's header and menu; «Panel» opens the
 *   full panel.
 *
 * Under the panel's dialogs (z-40 and up), which stay on top.
 */
export function MobileCopilotShell({ standalone }: { standalone: boolean }) {
  const t = useTranslations();
  const top = usePageTop(!standalone);
  if (!standalone && top === null) return null;

  return (
    <div
      data-testid="mobile-copilot"
      className={
        standalone
          ? "fixed inset-0 z-30 flex flex-col bg-white"
          : "fixed inset-x-0 bottom-0 z-[5] flex flex-col bg-white"
      }
      style={standalone ? undefined : { top: top ?? 0 }}
    >
      {/* The cookie settings button (bottom right, over every page) would sit on
          the send button: hidden here; it is on every other page. */}
      <style>{".kira-cookie-reopen{display:none!important}"}</style>
      {/* Orden HAC/1177/2024 art. 16.4: on every page, this one too. */}
      <div className={`px-3 empty:hidden ${standalone ? "pt-[env(safe-area-inset-top)]" : "pt-2"}`}>
        <VerifactuBanner />
      </div>
      <div className="flex-1 min-h-0">
        <CopilotPanel
          fullPage
          compact
          quickPrompts
          safeAreaTop={standalone}
          headerStart={
            standalone ? (
              <Link
                href="/dashboard"
                aria-label={t("copilotMobile.full_panel")}
                title={t("copilotMobile.full_panel")}
                className="flex h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-medium text-violet-700 hover:bg-violet-100"
              >
                <LayoutGrid className="h-5 w-5" aria-hidden />
                <span>{t("copilotMobile.panel")}</span>
              </Link>
            ) : null
          }
        />
      </div>
    </div>
  );
}
