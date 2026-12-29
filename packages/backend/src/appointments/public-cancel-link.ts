import { createHmac, timingSafeEqual } from "crypto";
import { DEFAULT_SALON_TIMEZONE } from "@kira/shared";
import { salonInstant } from "./salon-time";

/**
 * The client's "Cancelar mi cita" link, in the confirmation email and SMS of
 * a booking made online (the salon page, the widget, the chat receptionist).
 *
 * The token is the appointment id, signed (HMAC-SHA256 with a key derived
 * for this use only, 128 bits kept), so it cannot be guessed or made for
 * another appointment. It carries no personal data. It stops working once
 * the appointment has started or is no longer live: that is checked against
 * the appointment itself, so a moved appointment keeps its link. The same
 * token opens the appointment's calendar file (appointment-calendar.ts).
 *
 * Kept short on purpose: it goes in an SMS. A uuid is sent as its 16 bytes.
 */

const SIGNATURE_CHARS = 22;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function signature(payload: string, secret: string): string {
  const key = createHmac("sha256", secret).update("appointment-cancel:v1").digest();
  return createHmac("sha256", key).update(payload).digest("base64url").slice(0, SIGNATURE_CHARS);
}

export function appointmentCancelToken(appointmentId: string, secret: string): string {
  if (!UUID.test(appointmentId)) throw new Error("appointment id is not a uuid");
  const payload = Buffer.from(appointmentId.replace(/-/g, ""), "hex").toString("base64url");
  return `${payload}.${signature(payload, secret)}`;
}

/** The appointment id a token names, or null when it is malformed or not ours. */
export function parseAppointmentCancelToken(token: string, secret: string): string | null {
  const [payload, sig, extra] = String(token ?? "").split(".");
  if (!payload || !sig || extra !== undefined || !secret) return null;
  const expected = Buffer.from(signature(payload, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const hex = Buffer.from(payload, "base64url").toString("hex");
  if (hex.length !== 32) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Whether this server signed the link, whatever became of its appointment. */
export function isAppointmentCancelToken(token: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return !!env.JWT_SECRET && parseAppointmentCancelToken(token, env.JWT_SECRET) !== null;
}

/** The public page the link opens; null without a signing secret or for a non-uuid id. */
export function appointmentCancelUrl(appointmentId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const secret = env.JWT_SECRET;
  if (!secret || !UUID.test(appointmentId)) return null;
  const appBase = (env.APP_BASE_URL || env.FRONTEND_URL || "https://app.kiraroom.net").replace(/\/+$/, "");
  return `${appBase}/public/cita/${appointmentCancelToken(appointmentId, secret)}`;
}

/** appointmentCancelUrl naming the salon (`?salon=`): a booking let go unpaid is deleted, and only this says where to book again. */
export function heldBookingUrl(appointmentId: string, slug?: string | null): string | null {
  const link = appointmentCancelUrl(appointmentId);
  return link && slug ? `${link}?salon=${encodeURIComponent(slug)}` : link;
}

/** Bookings whose notices carry the link: those the client made herself, online. */
export function bookedOnline(appointment: { source?: string | null }): boolean {
  return appointment?.source === "online" || appointment?.source === "widget";
}

/**
 * A booking made by mistake can be undone online for this long, however near
 * it is: someone who picked the wrong hour for today had to call the salon.
 */
export const ONLINE_CANCEL_GRACE_MINUTES = 15;

type CancelTimes = {
  scheduledDate?: Date | string | null;
  scheduledTime?: string | null;
  createdAt?: Date | string | null;
  /** Paid online: the booking was made when she paid, not when she left to pay. */
  onlinePaidAt?: Date | string | null;
  tenant?: { minCancelHours?: number | null; timezone?: string | null } | null;
};

/**
 * Whether the client may still cancel online: outside the salon's
 * minCancelHours, or within ONLINE_CANCEL_GRACE_MINUTES of booking and before
 * it starts. `graceUntil` only in the second case: when that ends.
 */
export function onlineCancelTimes(appointment: CancelTimes, now: number = Date.now()): { open: boolean; graceUntil: Date | null } {
  const minHours = Math.max(0, Number(appointment.tenant?.minCancelHours) || 0);
  if (minHours === 0 || !appointment.scheduledDate || !appointment.scheduledTime) return { open: true, graceUntil: null };
  const starts = salonInstant(
    appointment.scheduledDate,
    appointment.scheduledTime,
    appointment.tenant?.timezone || DEFAULT_SALON_TIMEZONE,
  ).getTime();
  if (starts - now >= minHours * 3_600_000) return { open: true, graceUntil: null };
  const bookedAt = appointment.onlinePaidAt ?? appointment.createdAt;
  if (!bookedAt) return { open: false, graceUntil: null };
  const until = Math.min(new Date(bookedAt).getTime() + ONLINE_CANCEL_GRACE_MINUTES * 60_000, starts);
  return now < until ? { open: true, graceUntil: new Date(until) } : { open: false, graceUntil: null };
}

/**
 * Her link for a notice, while it does something: a booking she made online
 * that can still be cancelled online (onlineCancelTimes). Otherwise the page
 * only says it is too late (cancelFromLink), so the notice does not offer it.
 */
export function liveCancelUrl(
  appointment: CancelTimes & { id: string; source?: string | null },
  now: number = Date.now(),
): string | undefined {
  if (!bookedOnline(appointment) || !onlineCancelTimes(appointment, now).open) return undefined;
  return appointmentCancelUrl(appointment.id) || undefined;
}
