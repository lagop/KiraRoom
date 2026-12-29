import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { publicNameOf } from "../public-site/public-professional";
import { Observable, map } from "rxjs";
import { formatLocationAddress } from "../multi-location/client-locations";

/**
 * What an appointment response may carry.
 *
 * Appointment queries include the client, the professional and the tenant
 * whole (`include: { client: true, tenant: true, ... }`), and the responses
 * returned them as they came. That sent, among other things:
 * - the salon's Stripe secret keys (stored in plain text on the tenant) and
 *   the channel tokens kept in `tenant.features`;
 * - the client's password hash.
 * The public booking endpoint returned all of it to anyone who booked, and
 * since a booking attaches to the existing client with that email or phone,
 * booking with someone's phone number returned their record.
 */

/** The tenant fields an appointment response may show. */
const PUBLIC_TENANT_FIELDS = [
  "id",
  "name",
  "slug",
  "logo",
  "email",
  "phone",
  "timezone",
  "currency",
  "language",
  "minCancelHours",
] as const;

/** Never sent, wherever they appear in a response. */
const SECRET_FIELDS = new Set([
  "passwordHash",
  "stripeTestSecretKey",
  "stripeLiveSecretKey",
  "emailVerificationToken",
  "twoFactorSecret",
  "twoFactorPendingSecret",
  "twoFactorRecoveryCodes",
  "passwordResetToken",
  "tokenVersion",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  // Dates, Prisma Decimals and the like are values, not records to walk.
  return proto === Object.prototype || proto === null;
}

function pickTenant(tenant: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of PUBLIC_TENANT_FIELDS) {
    if (key in tenant) out[key] = tenant[key];
  }
  return out;
}

/** A copy of `value` without secrets: any `tenant` reduced to its public fields. */
export function scrubSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => scrubSecrets(item)) as unknown as T;
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (SECRET_FIELDS.has(key)) continue;
    out[key] = key === "tenant" && isPlainObject(field) ? pickTenant(field) : scrubSecrets(field);
  }
  return out as T;
}

/**
 * The professional of each service of a visit, as appointment responses
 * carry it: who does it, nothing else. The services used to include the
 * professional whole, so a professional's calendar received a colleague's
 * commission rate, personal email and phone, hire and termination dates,
 * settings and stats on any visit they shared. Nothing in the panel reads
 * more than the name and the photo of a service's professional.
 */
export const VISIT_LINE_PROFESSIONAL = {
  select: { id: true, firstName: true, lastName: true, profileImage: true },
} as const;

/**
 * The appointment's own professional as a staff member sees it when the
 * appointment is a colleague's (they do one of its services): the same
 * fields as VISIT_LINE_PROFESSIONAL. Their own professional, and every
 * professional for the owner and managers, is left whole.
 */
export function colleagueProfessional(professional: any): any {
  if (!professional || typeof professional !== "object") return professional;
  const { id, firstName, lastName, profileImage } = professional;
  return { id, firstName, lastName, profileImage };
}

/** Applies scrubSecrets to everything a controller returns. */
@Injectable()
export class ScrubSecretsInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((body) => scrubSecrets(body)));
  }
}

/**
 * The answer to a public booking: what the person who booked needs to see,
 * and nothing about the client record it was attached to or the salon.
 */
export function publicBooking(appointment: any) {
  return {
    id: appointment.id,
    status: appointment.status,
    // Already booked by this same attempt, whose answer was lost.
    ...(appointment.replayed === true ? { replayed: true } : {}),
    scheduledDate: appointment.scheduledDate,
    scheduledTime: appointment.scheduledTime,
    service: appointment.service
      ? { id: appointment.service.id, name: appointment.service.name, duration: appointment.service.duration }
      : null,
    professional: appointment.professional
      ? {
          id: appointment.professional.id,
          // As the salon's page names her ("Mostrar en la web"): a hidden
          // professional is "Profesional" here too.
          ...publicNameOf(appointment.professional),
        }
      : null,
    // Where, at a salon with several locations: the confirmation shows it.
    // Null when the appointment has no location (most salons).
    location: appointment.salonLocation
      ? {
          id: appointment.salonLocation.id,
          name: appointment.salonLocation.name,
          address: formatLocationAddress(appointment.salonLocation),
          phone: appointment.salonLocation.phone ?? null,
        }
      : null,
    // "Cancelar mi cita", the link her email carries, while she can still
    // cancel online (public-cancel-link.ts, liveCancelUrl).
    ...(typeof appointment.cancelUrl === "string" ? { cancelUrl: appointment.cancelUrl } : {}),
    ...(typeof appointment.cancelUntil === "string" ? { cancelUntil: appointment.cancelUntil } : {}),
    // Whether that link also lets her change the day (client-move.ts).
    ...(appointment.canMove === true ? { canMove: true } : {}),
    // "Añadir a mi calendario" (appointment-calendar.ts).
    ...(typeof appointment.calendar?.google === "string"
      ? { calendar: { google: appointment.calendar.google, file: appointment.calendar.file ?? null } }
      : {}),
    // She has to pay to confirm it (señal / pago anticipado): Stripe's
    // payment page and how long the slot is held. Without it the page showed
    // a plain confirmation and never sent her to pay (2026-11-13).
    ...publicPayment(appointment.payment),
  };
}

/** The payment a held booking needs, field by field; nothing when there is none. */
function publicPayment(payment: any) {
  if (!payment || payment.required !== true || typeof payment.checkoutUrl !== "string") return {};
  return {
    payment: {
      required: true as const,
      kind: payment.kind,
      amountCents: payment.amountCents,
      currency: payment.currency,
      checkoutUrl: payment.checkoutUrl,
      // This booking's own page, where Stripe sends her back too: how the
      // salon's page offers to finish it if she leaves with "back".
      ...(typeof payment.manageUrl === "string" ? { manageUrl: payment.manageUrl } : {}),
      holdUntil: payment.holdUntil,
    },
  };
}
