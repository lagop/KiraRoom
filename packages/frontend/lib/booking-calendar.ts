/** "Añadir a mi calendario" (backend appointments/appointment-calendar.ts). */
export interface BookingCalendar {
  google: string;
  file: string | null;
}

const isUrl = (value: unknown, fits: (u: URL) => boolean): value is string => {
  if (typeof value !== "string") return false;
  try {
    return fits(new URL(value));
  } catch {
    return false;
  }
};

/** The links of an answer from the server, and nothing else; null from an older one or a booking not confirmed yet. */
export function safeCalendar(value: unknown): BookingCalendar | null {
  const c = value as { google?: unknown; file?: unknown } | null | undefined;
  if (!isUrl(c?.google, (u) => u.origin === "https://calendar.google.com")) return null;
  const file = isUrl(c?.file, (u) => /^https?:$/.test(u.protocol) && u.pathname.endsWith("/cita.ics")) ? c?.file : null;
  return { google: c?.google as string, file: (file as string | null) ?? null };
}

/**
 * "10:15" on the salon's clock, as the appointment's own time and its email
 * say it, for "puedes cancelarla hasta las 10:15"; null without an instant.
 */
export function clockAt(instant: unknown, locale: string, timeZone?: string | null): string | null {
  if (typeof instant !== "string") return null;
  const d = new Date(instant);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", ...(timeZone ? { timeZone } : {}) });
}
