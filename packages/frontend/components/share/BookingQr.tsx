"use client";

import { useEffect, useState } from "react";
import { qrSvg } from "@/lib/share-download";
import { useTranslations } from "@/lib/use-translation";

/**
 * A QR code drawn in the browser from the address. Used by "Comparte tu
 * página" and by the onboarding wizard's completion card.
 */
export function BookingQr({ url, className }: { url: string; className?: string }) {
  const t = useTranslations();
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let alive = true;
    qrSvg(url).then((s) => alive && setSvg(s));
    return () => {
      alive = false;
    };
  }, [url]);
  // The SVG comes from the qrcode library, not from user input.
  return <div className={className} aria-label={t("dashboard.bookingQrAria", { url })} dangerouslySetInnerHTML={{ __html: svg }} />;
}
