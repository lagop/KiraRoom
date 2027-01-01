/**
 * A page left open keeps asking for the files of the version it was loaded
 * with. After a new one is published some are gone, and the screen that needs
 * them breaks. Loading the page again is all it takes, so it is done without
 * asking.
 */
const MISSING_FILE =
  /ChunkLoadError|Loading (CSS )?chunk|Failed to load chunk|dynamically imported module|Importing a module script failed/i;

/**
 * Once: when the page already comes from a reload and still breaks, the fault
 * is another one and the person sees the error screen, not a loop.
 */
export function shouldReloadForNewVersion(error: unknown, navigationType: string | undefined = currentNavigationType()): boolean {
  const e = error as { name?: string; message?: string } | null;
  return MISSING_FILE.test(`${e?.name ?? ""} ${e?.message ?? ""}`) && navigationType !== undefined && navigationType !== "reload";
}

function currentNavigationType(): string | undefined {
  if (typeof performance === "undefined" || !performance.getEntriesByType) return undefined;
  return (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
}
