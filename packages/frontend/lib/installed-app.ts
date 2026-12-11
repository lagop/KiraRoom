/**
 * The panel as an app on the phone (a PWA without a service worker): the
 * manifest (app/manifest.ts) opens it at the Copilot, and these helpers say
 * whether it is running installed, what install hint fits the phone, and
 * where a sign-in from it goes. The pure parts are tested in
 * installed-app.spec.ts.
 */

/** Where the installed app opens (the manifest's start_url). */
export const APP_START_PATH = "/dashboard/copilot?source=app";

/** The Copilot page, where a sign-in from the installed app lands. */
export const APP_HOME_PATH = "/dashboard/copilot";

/** localStorage key: the install hint was closed (it stays closed). */
export const INSTALL_HINT_DISMISSED_KEY = "kira_install_hint_dismissed";

export type InstallPlatform = "ios" | "android" | "other";

/** iPhone/iPad (Safari adds to the home screen by hand), Android, or anything else. */
export function installPlatformOf(userAgent: string, maxTouchPoints = 0): InstallPlatform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios";
  // iPadOS asks for the desktop site: a "Mac" with a touch screen.
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return "ios";
  if (/Android/i.test(userAgent)) return "android";
  return "other";
}

/** A phone or tablet, where installing the panel makes sense. */
export function isMobileUserAgent(userAgent: string, maxTouchPoints = 0): boolean {
  return installPlatformOf(userAgent, maxTouchPoints) !== "other" || /Mobi/i.test(userAgent);
}

/**
 * Which hint to show: none when already installed, dismissed or not on a
 * phone; the button on Android/Chrome once the browser offered the install
 * (beforeinstallprompt); the «Compartir → Añadir a pantalla de inicio» steps
 * on an iPhone, whose Safari has no install prompt.
 */
export function installHintKind(input: {
  standalone: boolean;
  dismissed: boolean;
  platform: InstallPlatform;
  mobile: boolean;
  canPrompt: boolean;
}): "prompt" | "ios-steps" | null {
  if (input.standalone || input.dismissed || !input.mobile) return null;
  if (input.canPrompt) return "prompt";
  if (input.platform === "ios") return "ios-steps";
  return null;
}

/**
 * Where to go after signing in: the `next` page when it is one of the
 * panel's (never another site: only a path under /dashboard), the Copilot
 * when running as the installed app, the panel's home otherwise.
 */
export function postLoginPath(next: string | null | undefined, standalone: boolean): string {
  if (typeof next === "string" && /^\/dashboard(\/|\?|$)/.test(next) && !next.startsWith("//") && !next.includes("\\")) {
    return next;
  }
  return standalone ? APP_HOME_PATH : "/dashboard";
}

/** Running as the installed app (display-mode: standalone, or iOS's navigator.standalone). */
export function isStandaloneApp(): boolean {
  if (typeof window === "undefined") return false;
  const iosStandalone = (window.navigator as (Navigator & { standalone?: boolean }) | undefined)?.standalone === true;
  const media =
    typeof window.matchMedia === "function" &&
    (window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches);
  return iosStandalone || media;
}

/** Where the manifest is served (app/manifest.webmanifest/route.ts). */
export const MANIFEST_PATH = "/manifest.webmanifest";

/** The app's violet (app/icon.svg) and the panel's white. */
export const APP_THEME_COLOR = "#7c3aed";
export const APP_BACKGROUND_COLOR = "#ffffff";

/**
 * The web app manifest. Linked only from the panel and its sign-in
 * (components/installed-app/installed-app-head.tsx), not from every page: a
 * salon's booking site added to a client's home screen must not become the
 * salon panel. Opens at the Copilot, full screen; the icons are drawn from
 * app/icon.svg (public/icons/). No service worker: nothing works offline.
 */
export function appManifest() {
  return {
    id: APP_HOME_PATH,
    name: "KiraRoom",
    short_name: "KiraRoom",
    description: "Tu salón en el móvil: pregunta al Copiloto por tu agenda y tus clientas.",
    lang: "es",
    dir: "ltr",
    start_url: APP_START_PATH,
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    theme_color: APP_THEME_COLOR,
    background_color: APP_BACKGROUND_COLOR,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
