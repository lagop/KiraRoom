import { fetchPublicSalonPage } from "@/lib/public-site-server";
import { canonicalUrl, salonSitemapXml } from "@/lib/salon-seo";

/**
 * sitemap.xml on the salon's own host: only its canonical page (the
 * proxy (proxy.ts) rewrites /sitemap.xml there to this route). It used to be the
 * platform's, listing every KiraRoom salon in each salon's Search Console.
 */
// Rendered per request: Next takes any sitemap.xml for a static file and would
// build a single one, for no salon. The API answer is still reused for
// SALON_PAGE_REVALIDATE_SECONDS (its fetch says so).
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ salonName: string }> }) {
  const { salonName } = await params;
  const page = await fetchPublicSalonPage(salonName);
  if (!page) return new Response("Not found", { status: 404 });
  return new Response(salonSitemapXml(page, canonicalUrl(page)), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
