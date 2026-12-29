import { AppointmentStatus } from "@prisma/client";
import { takesBookings } from "../common/guards/read-only-tenant.guard";
import { isTestBooking } from "../onboarding/test-booking";
import { bookedOnline, onlineCancelTimes } from "./public-cancel-link";
import { isLiveRow, normalizeAddons } from "./visit-totals";

/**
 * "Cambiar de día": the client moves her own online booking from the link in
 * her notice (public-cancel-link.ts), to a time the salon offers online.
 *
 * Once per booking (Appointment.clientMovedAt), and with the notice the salon
 * asks for to cancel. The service, its price and what she paid online stay on
 * the appointment: no money moves. For anything else she calls the salon.
 */

/**
 * open: she may move it. used: she already did once. call: the salon has to
 * (a visit with several professionals, a service no longer offered online,
 * a salon that takes no bookings now). off: nothing to move (cancelled, past,
 * unpaid, too late).
 */
export type ClientMoveState = "open" | "used" | "call" | "off";

type Movable = {
  status?: string | null;
  source?: string | null;
  professionalId?: string | null;
  clientMovedAt?: Date | string | null;
  paymentHoldUntil?: Date | string | null;
  depositPaid?: boolean | null;
  scheduledDate?: Date | string | null;
  scheduledTime?: string | null;
  createdAt?: Date | string | null;
  onlinePaidAt?: Date | string | null;
  addons?: unknown;
  isTest?: boolean | null;
  service?: { isActive?: boolean | null; isOnlineBookable?: boolean | null } | null;
  services?: ReadonlyArray<{ status?: any; professionalId?: string | null }> | null;
  tenant?: {
    minCancelHours?: number | null;
    timezone?: string | null;
    subscriptionStatus?: string | null;
    blockedAt?: Date | null;
  } | null;
};

const MOVABLE_STATUSES: string[] = [AppointmentStatus.pending, AppointmentStatus.confirmed];

export function clientMoveState(appointment: Movable, now: number = Date.now()): ClientMoveState {
  if (!bookedOnline(appointment) || isTestBooking(appointment as any)) return "off";
  if (!MOVABLE_STATUSES.includes(String(appointment.status))) return "off";
  // Held while she pays: not a booking yet.
  if (appointment.paymentHoldUntil && !appointment.depositPaid) return "off";
  if (!onlineCancelTimes(appointment, now).open) return "off";
  if (appointment.clientMovedAt) return "used";
  if (!takesBookings(appointment.tenant)) return "call";
  if (!appointment.service?.isActive || !appointment.service.isOnlineBookable) return "call";
  const several = (appointment.services ?? []).some(
    (row) => isLiveRow(row) && !!row.professionalId && row.professionalId !== appointment.professionalId,
  );
  return several ? "call" : "open";
}

/**
 * Whether somebody else may take it when her professional has no time: only a
 * visit that is just its service. Others stay with who was going to do them.
 */
export function anyoneMayTakeIt(appointment: Pick<Movable, "services" | "addons">): boolean {
  return (
    (appointment.services ?? []).filter((row) => isLiveRow(row)).length <= 1 &&
    normalizeAddons(appointment.addons as any).length === 0
  );
}
