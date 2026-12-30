import type { Metadata } from "next";
import { NotFoundScreen } from "@/components/not-found-screen";
import { translatorFor } from "@/lib/translate";

export const metadata: Metadata = { title: translatorFor("es")("notFoundPage.title") };

/** An address that leads nowhere: Next's own page says so in English. */
export default function NotFound() {
  return <NotFoundScreen />;
}
