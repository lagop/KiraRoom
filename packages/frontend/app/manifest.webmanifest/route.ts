import { appManifest } from "@/lib/installed-app";

/**
 * /manifest.webmanifest: the panel as an app on the phone. A route rather than
 * app/manifest.ts, which Next would link from every page (salons' booking
 * sites included); the panel links it itself (installed-app-head.tsx).
 */
export const dynamic = "force-static";

export function GET() {
  return new Response(JSON.stringify(appManifest()), {
    headers: {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
