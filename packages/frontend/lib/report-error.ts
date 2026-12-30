/**
 * Tells KiraRoom that a screen broke (POST /client-errors). The server
 * answered well, so nobody would hear of it unless the salon wrote.
 *
 * It sends the error and the screen: no account, no cookie, nothing written
 * on the device. The server takes any email, phone or token out of the text.
 * Reporting never breaks anything: whatever goes wrong here is dropped.
 */
export type ErrorKind = "render" | "server" | "error" | "unhandledrejection";

export interface ErrorReport {
  kind: ErrorKind;
  message: string;
  stack?: string;
  path?: string;
  digest?: string;
}

/** A page that fails in a loop says so a few times, not a thousand. */
export const MAX_REPORTS_PER_PAGE = 5;

/** Not faults of ours; the server drops them too (client-errors/client-error.ts). */
const NOISE =
  /ResizeObserver loop|^Script error\.?$|-extension:\/\/|ChunkLoadError|Loading (CSS )?chunk|Failed to load chunk|dynamically imported module|Importing a module script failed|Failed to fetch|NetworkError when attempting|^Load failed$|network connection was lost|AbortError|operation was aborted/i;

/** What to send for something thrown, or null when it says nothing or is not ours. */
export function buildReport(kind: ErrorKind, thrown: unknown, path?: string): ErrorReport | null {
  const error = thrown as { name?: string; message?: string; stack?: string; digest?: string; status?: number } | null;
  const text = typeof thrown === "string" ? thrown : typeof error?.message === "string" ? error.message : "";
  const message = error?.name && error.name !== "Error" && text ? `${error.name}: ${text}` : text;
  if (!message) return null;
  // An answer of the API nobody caught: refusals are normal, and its own failures are already reported there.
  if (kind === "unhandledrejection" && typeof error?.status === "number") return null;
  if (NOISE.test(message) || NOISE.test(text) || NOISE.test(error?.stack ?? "")) return null;
  return {
    kind,
    message: message.slice(0, 1000),
    ...(error?.stack ? { stack: String(error.stack).slice(0, 6000) } : {}),
    ...(path ? { path: path.slice(0, 500) } : {}),
    ...(error?.digest ? { digest: String(error.digest).slice(0, 100) } : {}),
  };
}

const sent = new Set<string>();

/** Once for each different error of the page, MAX_REPORTS_PER_PAGE in all. */
export function shouldSend(report: ErrorReport, already: Set<string> = sent): boolean {
  const key = `${report.path}|${report.message}`;
  if (already.has(key) || already.size >= MAX_REPORTS_PER_PAGE) return false;
  already.add(key);
  return true;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export function reportError(kind: ErrorKind, thrown: unknown): void {
  // While developing, the error is on the screen.
  if (process.env.NODE_ENV !== "production" || typeof window === "undefined") return;
  try {
    const report = buildReport(kind, thrown, window.location.pathname);
    if (!report || !shouldSend(report)) return;
    void fetch(`${API_URL}/client-errors`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report),
      credentials: "omit",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* reporting must not break anything else */
  }
}
