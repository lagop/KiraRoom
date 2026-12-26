import { redirect } from "next/navigation";
import { carriedQuery } from "@/lib/client-area-redirect";

/**
 * Clients no longer have accounts. The proxy sends the old client-area
 * addresses to the booking page (lib/client-area-redirect.ts); this page
 * does the same if a request ever reaches it, so a bookmark never 404s.
 */
export default async function RetiredClientArea({
  params,
  searchParams,
}: {
  params: Promise<{ salonName: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { salonName } = await params;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries((await searchParams) ?? {})) {
    if (typeof value === "string") query.set(key, value);
  }
  redirect(`/sites/${encodeURIComponent(salonName)}${carriedQuery(query.toString())}`);
}
