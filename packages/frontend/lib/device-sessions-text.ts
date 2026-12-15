/**
 * How «Tus dispositivos» names and orders a session. Pure, tested in
 * installed-app.spec.ts; the API calls are in device-sessions.ts.
 */
import { DEFAULT_LOCALE } from "./date-format";

export interface DeviceSession {
  id: string;
  /** «iPhone · app», «Windows · Chrome»; null on sessions from before it was kept. */
  deviceLabel: string | null;
  /** Signed in from the installed app (the 60-day session). */
  app: boolean;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  /** This device (only in the person's own list). */
  current: boolean;
}

/** The device's name, or a plain one for sessions from before it was kept. */
export function deviceName(s: Pick<DeviceSession, "deviceLabel">): string {
  return s.deviceLabel?.trim() || "Dispositivo sin identificar";
}

/** «App instalada» or «Navegador». */
export function deviceKind(s: Pick<DeviceSession, "app">): string {
  return s.app ? "App instalada" : "Navegador";
}

/** «Ahora mismo», «Hace 5 min», «Hace 3 h», «Ayer», «12 dic.». */
export function lastUsedText(iso: string, now: Date = new Date(), locale: string = DEFAULT_LOCALE): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return "";
  const minutes = Math.floor((now.getTime() - when.getTime()) / 60_000);
  if (minutes < 2) return "Ahora mismo";
  if (minutes < 60) return `Hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Hace ${hours} h`;
  if (hours < 48) return "Ayer";
  return when.toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** This device first, then the most recently used. */
export function sortSessions<T extends Pick<DeviceSession, "current" | "lastUsedAt">>(sessions: T[]): T[] {
  return [...sessions].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    return new Date(b.lastUsedAt).getTime() - new Date(a.lastUsedAt).getTime();
  });
}
