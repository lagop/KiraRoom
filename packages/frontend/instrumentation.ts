import type { Instrumentation } from "next";
import { buildReport } from "./lib/report-error";

/**
 * A page that could not be made on the server. The browser is told only a
 * reference (the digest); the error itself is here, so it is sent from here.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request) => {
  if (process.env.NODE_ENV !== "production") return;
  const api = process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL;
  const report = buildReport("server", error, request.path);
  if (!api || !report) return;
  await fetch(`${api}/client-errors`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(report),
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined);
};
