import * as ics from "ics";
import { DEFAULT_SALON_TIMEZONE } from "@kira/shared";
import { appointmentCancelToken } from "./public-cancel-link";
import { salonInstant } from "./salon-time";
import { clientText as t } from "../translations/client-texts";

/**
 * "Añadir a mi calendario", for the client: on the confirmation screen, in
 * the confirmation and change emails and on her appointment's page. Two
 * links: Google Calendar's own form, already filled in, and a calendar file
 * for the iPhone, Outlook and the rest. Nothing is sent to anyone unless she
 * opens one of them.
 */
export interface CalendarLinks {
  google: string;
  /** The .ics file; null while the server does not know its own public address (API_BASE_URL). */
  file: string | null;
}

interface CalendarVisit {
  id: string;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
  scheduledDate: Date | string;
  scheduledTime: string;
  duration?: number | null;
  serviceName?: string | null;
  service?: { name?: string | null } | null;
  tenant?: { name?: string | null; timezone?: string | null } | null;
}

/** Where it is, and the salon's phone: the location's own at a salon with several. */
export interface CalendarPlace {
  address?: string | null;
  phone?: string | null;
}

function visitEvent(visit: CalendarVisit, place: CalendarPlace) {
  const start = salonInstant(visit.scheduledDate, visit.scheduledTime, visit.tenant?.timezone || DEFAULT_SALON_TIMEZONE);
  const end = new Date(start.getTime() + (visit.duration || 60) * 60_000);
  const salon = visit.tenant?.name || "KiraRoom";
  const service = visit.serviceName || visit.service?.name || t("calendar.visit");
  return {
    start,
    end,
    title: t("calendar.title", { service, salon }),
    location: [salon, place.address].filter(Boolean).join(", "),
    details: place.phone ? t("calendar.phone", { phone: place.phone }) : "",
  };
}

/** "20261229T093000Z" */
const compact = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export function calendarLinks(
  visit: CalendarVisit,
  place: CalendarPlace,
  env: NodeJS.ProcessEnv = process.env,
): CalendarLinks {
  const event = visitEvent(visit, place);
  const google = new URL("https://calendar.google.com/calendar/render");
  google.searchParams.set("action", "TEMPLATE");
  google.searchParams.set("text", event.title);
  google.searchParams.set("dates", `${compact(event.start)}/${compact(event.end)}`);
  google.searchParams.set("location", event.location);
  if (event.details) google.searchParams.set("details", event.details);
  const api = (env.API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const file =
    api && env.JWT_SECRET
      ? `${api}/api/v1/public/appointments/${appointmentCancelToken(visit.id, env.JWT_SECRET)}/cita.ics`
      : null;
  return { google: google.toString(), file };
}

/**
 * The calendar file. Its id is the appointment's and its sequence grows with
 * each change, so adding a moved appointment again moves the entry instead
 * of leaving two.
 */
export function calendarFile(visit: CalendarVisit, place: CalendarPlace): string {
  const event = visitEvent(visit, place);
  const changed = new Date(visit.updatedAt ?? 0).getTime() - new Date(visit.createdAt ?? 0).getTime();
  const { error, value } = ics.createEvents([{
    title: event.title,
    start: event.start.getTime(),
    startInputType: "utc",
    startOutputType: "utc",
    end: event.end.getTime(),
    endInputType: "utc",
    endOutputType: "utc",
    location: event.location,
    ...(event.details ? { description: event.details } : {}),
    uid: `${visit.id}@kiraroom.net`,
    status: "CONFIRMED",
    productId: "KiraRoom/ICS",
  }]);
  if (error || !value) throw error ?? new Error("empty calendar file");
  // The library does not write it.
  return value.replace(/(\r\nUID:[^\r\n]*)/, `$1\r\nSEQUENCE:${Math.max(0, Math.floor(changed / 1000))}`);
}
