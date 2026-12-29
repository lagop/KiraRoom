"use client";

import { useEffect, useState } from "react";
import { salonClockNoteKey } from "@/lib/salon-clock-note";

/** "Hora de Canarias" beside a booking's hours; nothing when the device is on the salon's time. */
export function SalonClockNote({
  timeZone,
  day,
  t,
  className = "",
}: {
  timeZone?: string | null;
  day?: string | null;
  /** The booking page's own: it speaks the salon's language. */
  t: (key: string) => string;
  className?: string;
}) {
  // After mounting: the server does not know the device's clock.
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => setKey(salonClockNoteKey(timeZone, day)), [timeZone, day]);
  if (!key) return null;
  return (
    <span data-test="salon-clock" className={className}>
      {t(key)}
    </span>
  );
}
