import { ForbiddenException } from "@nestjs/common";
import { isReadOnlyStatus } from "../common/guards/read-only-tenant.guard";
import { clientText as t } from "../translations/client-texts";

/**
 * Whether a salon is set up to take bookings online ("bookingReady"): at
 * least one active service it takes online (isActive and isOnlineBookable)
 * AND at least one active professional.
 *
 * A new salon is live at /sites/<slug> from signup, before the setup wizard
 * has created anything. Until it is ready the page and the widget say "Este
 * salón está preparando sus reservas online" instead of an empty form, the
 * web chat is not shown, the receptionist answers a fixed message without
 * calling the model, and an online booking or availability request is
 * refused (SALON_NOT_READY).
 *
 * Says nothing about the plan: a read-only salon may be "ready" and still
 * take no bookings (bookingUnavailableReason).
 */
export function isBookingReady(counts: { onlineServices: number; activeProfessionals: number }): boolean {
  return counts.onlineServices > 0 && counts.activeProfessionals > 0;
}

/** What salonBookingReady reads: one lookup of each. */
export interface BookingReadyDb {
  service: { findFirst(args: any): Promise<unknown> };
  professional: { findFirst(args: any): Promise<unknown> };
}

/** The `where` of a service a client can book online. */
export const ONLINE_SERVICE_WHERE = { isActive: true, isOnlineBookable: true } as const;

/** isBookingReady from the database: one row of each is enough. */
export async function salonBookingReady(db: BookingReadyDb, tenantId: string): Promise<boolean> {
  const [service, professional] = await Promise.all([
    db.service.findFirst({ where: { tenantId, ...ONLINE_SERVICE_WHERE }, select: { id: true } }),
    db.professional.findFirst({ where: { tenantId, isActive: true }, select: { id: true } }),
  ]);
  return isBookingReady({ onlineServices: service ? 1 : 0, activeProfessionals: professional ? 1 : 0 });
}

/** What a client is told when the salon is not ready yet (API refusals). */
export const SALON_NOT_READY_MESSAGE = t("publicsite.error.salonNotReady");

/** The refusal of an online booking or availability request before the salon is ready. */
export function salonNotReadyError(): ForbiddenException {
  return new ForbiddenException({ code: "SALON_NOT_READY", message: SALON_NOT_READY_MESSAGE });
}

/** Throws salonNotReadyError unless the salon is ready to take online bookings. */
export async function assertSalonBookingReady(db: BookingReadyDb, tenantId: string): Promise<void> {
  if (!(await salonBookingReady(db, tenantId))) throw salonNotReadyError();
}

/**
 * Why the salon's page and widget take no online booking right now, or null
 * when they do:
 * - "read_only": trial ended, cancelled or suspended; the booking would be
 *   refused at the end (appointments.service).
 * - "not_ready": not set up yet (isBookingReady): no active service it takes
 *   online, or nobody active to book with (a new salon before the setup
 *   wizard is done, or a team all switched off). It used to be
 *   "no_professional", which only looked at the team (audit 7 N11); the
 *   frontend still reads that one as "not_ready".
 */
export type BookingUnavailableReason = "read_only" | "not_ready";

export function bookingUnavailableReason(
  subscriptionStatus: string | null | undefined,
  bookingReady: boolean,
): BookingUnavailableReason | null {
  if (isReadOnlyStatus(subscriptionStatus)) return "read_only";
  if (!bookingReady) return "not_ready";
  return null;
}
