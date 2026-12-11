"use client";

import { useEffect, useState } from "react";
import { isStandaloneApp } from "./installed-app";

/**
 * Whether the page runs as the installed app. False on the server and on the
 * first render (so it hydrates), then the real value, kept up to date.
 */
export function useStandaloneApp(): boolean {
  const [standalone, setStandalone] = useState(false);
  useEffect(() => {
    setStandalone(isStandaloneApp());
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(display-mode: standalone)");
    const onChange = () => setStandalone(isStandaloneApp());
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, []);
  return standalone;
}

/** Below Tailwind's md breakpoint (a phone), after mount. */
export function usePhoneWidth(): boolean {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return phone;
}

/** Chrome's install offer (beforeinstallprompt), kept until it is used. */
export interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredPrompt: InstallPromptEvent | null = null;
const promptListeners = new Set<(e: InstallPromptEvent | null) => void>();

// Listened for as soon as this module loads: Chrome fires the event once,
// shortly after the page loads, maybe before the hint is on screen.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e as InstallPromptEvent;
    promptListeners.forEach((l) => l(deferredPrompt));
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    promptListeners.forEach((l) => l(null));
  });
}

/** The browser's install offer when it made one (Android/Chrome, desktop Chrome and Edge). */
export function useInstallPrompt(): {
  canPrompt: boolean;
  install: () => Promise<"accepted" | "dismissed" | "unavailable">;
} {
  const [event, setEvent] = useState<InstallPromptEvent | null>(null);
  useEffect(() => {
    setEvent(deferredPrompt);
    promptListeners.add(setEvent);
    return () => {
      promptListeners.delete(setEvent);
    };
  }, []);
  return {
    canPrompt: event !== null,
    install: async () => {
      const e = deferredPrompt;
      if (!e) return "unavailable";
      await e.prompt();
      const { outcome } = await e.userChoice;
      // A prompt works once.
      deferredPrompt = null;
      promptListeners.forEach((l) => l(null));
      return outcome;
    },
  };
}
