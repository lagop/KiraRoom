"use client";

import { useEffect } from "react";
import { APP_THEME_COLOR, MANIFEST_PATH } from "@/lib/installed-app";

/** The tags this component adds, marked so they are found again and removed. */
const MARK = "data-kira-app";

const TAGS: Array<{ tag: "link" | "meta"; attrs: Record<string, string> }> = [
  { tag: "link", attrs: { rel: "manifest", href: MANIFEST_PATH } },
  { tag: "link", attrs: { rel: "apple-touch-icon", href: "/icons/apple-touch-icon.png", sizes: "180x180" } },
  // iPhone: «Añadir a pantalla de inicio» opens it full screen, named KiraRoom.
  { tag: "meta", attrs: { name: "apple-mobile-web-app-capable", content: "yes" } },
  { tag: "meta", attrs: { name: "mobile-web-app-capable", content: "yes" } },
  { tag: "meta", attrs: { name: "apple-mobile-web-app-title", content: "KiraRoom" } },
  { tag: "meta", attrs: { name: "apple-mobile-web-app-status-bar-style", content: "default" } },
  { tag: "meta", attrs: { name: "theme-color", content: APP_THEME_COLOR } },
];

/**
 * Makes the panel installable on the phone: the manifest, the iPhone's
 * home-screen tags and viewport-fit=cover (the installed app reaches under
 * the notch; the Copilot's bars pad themselves with the safe-area insets).
 *
 * Added by the panel and its sign-in only, on mount, rather than by the root
 * layout: every page shares that one, salons' booking sites included, and a
 * client adding her salon's site to the home screen must not get the panel.
 */
export function InstalledAppHead() {
  useEffect(() => {
    const head = document.head;
    const added: Element[] = [];
    for (const { tag, attrs } of TAGS) {
      const key = attrs.rel ? `${tag}[rel="${attrs.rel}"]` : `${tag}[name="${attrs.name}"]`;
      if (head.querySelector(key)) continue;
      const el = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      el.setAttribute(MARK, "");
      head.appendChild(el);
      added.push(el);
    }

    const viewport = head.querySelector('meta[name="viewport"]');
    const before = viewport?.getAttribute("content") ?? null;
    if (viewport && before !== null && !/viewport-fit/.test(before)) {
      viewport.setAttribute("content", `${before}, viewport-fit=cover`);
    }

    return () => {
      for (const el of added) el.remove();
      if (viewport && before !== null) viewport.setAttribute("content", before);
    };
  }, []);
  return null;
}
