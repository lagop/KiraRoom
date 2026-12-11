import { clockOf } from "../appointments/visit-totals";

/** The appointment events a device can ask to be told about. */
export const PUSH_EVENTS = ["booked", "cancelled", "rescheduled"] as const;
export type PushEvent = (typeof PUSH_EVENTS)[number];

/** Her own appointments, or (owner/admin who asked for it) the whole salon's. */
export type PushScope = "own" | "salon";

/** What the service worker (packages/frontend/public/sw.js) shows. */
export interface PushPayload {
  title: string;
  body: string;
  /** A path in the panel, opened on tap (same origin as the worker). */
  url: string;
  /** One notice per appointment on the device: a later change replaces it. */
  tag: string;
}

const TITLES: Record<PushEvent, string> = {
  booked: "Nueva reserva",
  cancelled: "Cita cancelada",
  rescheduled: "Cita movida",
};

/**
 * The salon's day of an appointment, as "jue 12 dic". scheduledDate holds the
 * salon's calendar day at 00:00 UTC (whatever its time zone), so it is read
 * in UTC; the time is the salon's clock (clockOf).
 */
export function salonDayLabel(date: Date | string): string {
  const d = typeof date === "string" ? new Date(`${date.slice(0, 10)}T00:00:00.000Z`) : new Date(date);
  if (isNaN(d.getTime())) return "";
  const part = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("es-ES", { ...opts, timeZone: "UTC" }).format(d).replace(/\.$/, "");
  return `${part({ weekday: "short" })} ${d.getUTCDate()} ${part({ month: "short" })}`;
}

export function salonWhen(date: Date | string, time: string | null | undefined, timeZone: string): string {
  const day = salonDayLabel(date);
  const clock = time ? (clockOf(time, timeZone) ?? time) : null;
  return clock ? `${day}, ${clock}` : day;
}

export interface AppointmentPushInput {
  kind: PushEvent;
  scope: PushScope;
  appointmentId: string;
  timeZone: string;
  scheduledDate: Date | string;
  scheduledTime: string | null;
  /** Before a move. */
  oldDate?: Date | string | null;
  oldTime?: string | null;
  /** The device asked for the client's name and the service. */
  showDetails: boolean;
  clientName?: string | null;
  serviceName?: string | null;
  /** The appointment's professional: named on the whole salon's notices. */
  professionalFirstName?: string | null;
}

/**
 * The notice for one device. Private by default: a lock screen shows the
 * event and the time only -- not who the client is or what she booked --
 * unless the person turned "Mostrar el nombre de la clienta y el servicio"
 * on for that device. A notice about a colleague's appointment (the whole
 * salon's) names the colleague by first name.
 */
export function appointmentPushPayload(input: AppointmentPushInput): PushPayload {
  const when = salonWhen(input.scheduledDate, input.scheduledTime, input.timeZone);
  const moved =
    input.kind === "rescheduled" && input.oldDate
      ? `${salonWhen(input.oldDate, input.oldTime ?? null, input.timeZone)} → ${when}`
      : when;
  const title = `${TITLES[input.kind]} · ${moved}`;

  const parts: string[] = [];
  if (input.showDetails) {
    const client = (input.clientName ?? "").trim();
    const service = (input.serviceName ?? "").trim();
    if (client) parts.push(client);
    if (service) parts.push(service);
  }
  const professional = (input.professionalFirstName ?? "").trim();
  if (input.scope === "salon" && professional) parts.push(`con ${professional}`);
  const body = parts.length > 0 ? parts.join(" · ") : "Toca para ver la cita.";

  return {
    title,
    body,
    url: `/dashboard/appointments/${input.appointmentId}`,
    tag: `appointment-${input.appointmentId}`,
  };
}

/** The test notice ("Enviar aviso de prueba"). */
export function testPushPayload(): PushPayload {
  return {
    title: "Avisos activados",
    body: "Así verás en este dispositivo las reservas, cancelaciones y cambios de hora.",
    url: "/dashboard/settings/seguridad",
    tag: "kiraroom-test",
  };
}
