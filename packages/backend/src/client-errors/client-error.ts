import { createHash } from "node:crypto";
import { scrubText } from "../common/ops-alerts/scrub-text";

/**
 * What a browser tells us when one of our screens breaks. Pure: the service
 * decides what to do with it.
 */
export const CLIENT_ERROR_KINDS = ["render", "server", "error", "unhandledrejection"] as const;
/**
 * render: the page was replaced by its "algo ha fallado" screen;
 * server: the page could not be made on the server (Next);
 * error / unhandledrejection: something failed in the background and the
 * page is still there.
 */
export type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number];

export interface ClientErrorReport {
  kind: ClientErrorKind;
  message: string;
  stack?: string;
  path?: string;
  digest?: string;
}

/** The page is gone for whoever was looking at it. */
export function breaksThePage(kind: ClientErrorKind): boolean {
  return kind === "render" || kind === "server";
}

/** Not ours: a browser extension, a lost connection, a tab left open across a deploy. */
const NOISE = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  /(chrome|moz|safari(-web)?)-extension:\/\//i,
  /ChunkLoadError|Loading (CSS )?chunk|error loading dynamically imported module|Importing a module script failed|Failed to load chunk/i,
  /Failed to fetch|NetworkError when attempting|^Load failed$|network connection was lost|AbortError|The operation was aborted/i,
];

export function isNoise(report: { message: string; stack?: string }): boolean {
  const text = `${report.message}\n${report.stack ?? ""}`;
  return NOISE.some((re) => re.test(text) || re.test(report.message.trim()));
}

/**
 * The screen, without whose: `/dashboard/clients/<id>` is one screen for
 * every client, and `/public/cita/<token>` opens somebody's booking. A
 * salon's slug stays: which salon's page broke is what we need to know.
 */
export function screenOf(path: string | null | undefined): string {
  const clean = String(path ?? "").split(/[?#]/)[0].slice(0, 300);
  if (!clean.startsWith("/")) return "/";
  const parts = clean.split("/").map((p) => {
    if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(p) || /^\d+$/.test(p)) return ":id";
    if (p.length >= 24 && !/^[a-z]+(-[a-z]+)*$/.test(p)) return ":token";
    return p.includes("@") || p.includes("%40") ? ":text" : p;
  });
  return parts.join("/");
}

export function cleanReport(report: ClientErrorReport): ClientErrorReport & { path: string } {
  return {
    kind: report.kind,
    message: scrubText(report.message, 300).trim() || "(sin mensaje)",
    stack: report.stack ? scrubText(report.stack, 3000) : undefined,
    path: screenOf(report.path),
    digest: report.digest?.replace(/[^\w-]/g, "").slice(0, 60) || undefined,
  };
}

/** The same failure of the same screen, whoever it happens to and whatever ids it quotes. */
export function fingerprint(report: { message: string; path: string }): string {
  const message = report.message.replace(/[0-9a-f-]{8,}|\d+/gi, "#").toLowerCase();
  // One salon's page and another's are the same screen.
  const screen = report.path.replace(/^\/sites\/[^/]+/, "/sites/:salon");
  return createHash("sha256").update(`${screen}|${message}`).digest("hex").slice(0, 16);
}
