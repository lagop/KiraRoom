import { HttpException, HttpStatus, Logger } from "@nestjs/common";
import { createHmac } from "crypto";
import type { AppointmentSource, Prisma } from "@prisma/client";
import { RedisService } from "../common/cache/redis.service";
import { addressKey } from "../common/client-ip";
import { clientEmailFilter, normalizeClientEmail } from "../clients/client-contact";
import { phoneKey, samePhone } from "../common/phone";
import { clientText as t } from "../translations/client-texts";

/**
 * Caps on the bookings anyone can make from a salon's page or its widget
 * (createOnline). The 5 a minute per address stopped bursts only: at that
 * pace one computer could fill a salon's diary, and each booking emails
 * whatever address was typed (security audit 2026-12-26).
 *
 * - per address: attempts a day in one salon and in all of them. Generous,
 *   since phones on one operator share an address;
 * - per person (her phone or her email): bookings still to come in the salon,
 *   and bookings made in a day across every salon, which is what limits the
 *   confirmation emails one inbox can get;
 * - per salon: bookings from its page and widget in a day. By the size of its
 *   team (salonDailyCap), or what the console sets for that salon. At half of
 *   it KiraRoom is told, and on reaching it the salon too
 *   (public-booking-notices.service.ts): a good campaign must not be cut in
 *   silence.
 *
 * Env: PUBLIC_BOOKINGS_PER_ADDRESS_SALON_DAY, PUBLIC_BOOKINGS_PER_ADDRESS_DAY,
 * PUBLIC_BOOKINGS_PER_PERSON_PENDING, PUBLIC_BOOKINGS_PER_PERSON_DAY,
 * PUBLIC_BOOKINGS_PER_SALON_DAY (the least a salon gets) and
 * PUBLIC_BOOKINGS_PER_PROFESSIONAL_DAY. The panel and the chat receptionist, which
 * has its own limits, do not pass through here.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const logger = new Logger("PublicBookingCaps");

export interface PublicBookingLimits {
  perAddressSalonDay: number;
  perAddressDay: number;
  perPersonPending: number;
  perPersonDay: number;
  /** The least a salon gets, however small its team. */
  perSalonDay: number;
  perProfessionalDay: number;
}

function limitFrom(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n > 0 ? n : fallback;
}

export function publicBookingLimits(env: NodeJS.ProcessEnv = process.env): PublicBookingLimits {
  return {
    perAddressSalonDay: limitFrom(env.PUBLIC_BOOKINGS_PER_ADDRESS_SALON_DAY, 20),
    perAddressDay: limitFrom(env.PUBLIC_BOOKINGS_PER_ADDRESS_DAY, 60),
    perPersonPending: limitFrom(env.PUBLIC_BOOKINGS_PER_PERSON_PENDING, 6),
    perPersonDay: limitFrom(env.PUBLIC_BOOKINGS_PER_PERSON_DAY, 8),
    perSalonDay: limitFrom(env.PUBLIC_BOOKINGS_PER_SALON_DAY, 150),
    perProfessionalDay: limitFrom(env.PUBLIC_BOOKINGS_PER_PROFESSIONAL_DAY, 30),
  };
}

export interface SalonDailyCap {
  /** Bookings in 24 hours after which the next one is refused. */
  limit: number;
  /** Bookings in 24 hours at which KiraRoom is told. Nothing is refused. */
  warnAt: number;
  /** What the limit would be without the console's. */
  automatic: number;
  /** What the console set for this salon. */
  override: number | null;
  professionals: number;
}

export function salonDailyCap(
  salon: { professionals: number; override?: number | null },
  limits: Pick<PublicBookingLimits, "perSalonDay" | "perProfessionalDay"> = publicBookingLimits(),
): SalonDailyCap {
  const automatic = Math.max(limits.perSalonDay, limits.perProfessionalDay * salon.professionals);
  const override = salon.override ?? null;
  const limit = override ?? automatic;
  return { limit, warnAt: Math.ceil(limit / 2), automatic, override, professionals: salon.professionals };
}

/** The bookings that count: from the salon's page and its widget, cancelled ones included. */
export const FROM_OUTSIDE = { source: { in: ["online", "widget"] as AppointmentSource[] } };

/** When the 24 hours that count began. */
export function bookingDayStart(now: Date): Date {
  return new Date(now.getTime() - DAY_MS);
}

/** What salonDailyCap needs of a salon. */
export const SALON_CAP_SELECT = {
  publicBookingsPerDay: true,
  _count: { select: { professionals: { where: { isActive: true } } } },
} satisfies Prisma.TenantSelect;

type SalonCapRow = { publicBookingsPerDay: number | null; _count: { professionals: number } };

export function capOfSalon(row: SalonCapRow | null, limits?: PublicBookingLimits): SalonDailyCap {
  return salonDailyCap({ professionals: row?._count.professionals ?? 0, override: row?.publicBookingsPerDay }, limits);
}

/** Redis: how many different addresses tried to book in a salon on a UTC day. A number, never the addresses. */
export function addressesTriedKey(tenantId: string, at: Date): string {
  return `pubbook:addresses:${at.toISOString().slice(0, 10)}:${tenantId}`;
}

export class PublicBookingLimitException extends HttpException {
  constructor(message: string = t("appointment.error.tooManyOnlineBookings")) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: "PUBLIC_BOOKING_LIMIT",
        message,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

interface Booker {
  tenantId: string;
  ip?: string;
  email?: string | null;
  phone?: string | null;
}

/** Called at half the salon's cap ("high") and when a booking is refused for it ("reached"). */
export type SalonCapNotice = (level: "high" | "reached", cap: SalonDailyCap) => void;

/** Throws a 429 when this booking goes over a cap. The log names the cap and the salon, nobody's details. */
export async function assertPublicBookingAllowed(
  db: {
    appointment: { count(args: any): Promise<number>; findMany(args: any): Promise<any[]> };
    tenant: { findUnique(args: any): Promise<any> };
  },
  redis: Pick<RedisService, "increment"> | undefined,
  who: Booker,
  opts: { limits?: PublicBookingLimits; now?: Date; notice?: SalonCapNotice } = {},
): Promise<void> {
  const { limits = publicBookingLimits(), now = new Date(), notice } = opts;
  const refuse = (cap: string, message?: string): never => {
    logger.warn(`Public booking refused in salon ${who.tenantId}: ${cap} cap reached`);
    throw new PublicBookingLimitException(message);
  };

  if (who.ip && redis) {
    const day = now.toISOString().slice(0, 10);
    const address = createHmac("sha256", process.env.JWT_SECRET || "kiraroom")
      .update(`public-booking-ip|${addressKey(who.ip)}`)
      .digest("base64url");
    const tries = await redis.increment(`pubbook:${day}:${address}:${who.tenantId}`, 90_000);
    if (tries === 1) await redis.increment(addressesTriedKey(who.tenantId, now), 2 * 86_400);
    if (tries > limits.perAddressSalonDay) {
      refuse("address in this salon");
    }
    if ((await redis.increment(`pubbook:${day}:${address}`, 90_000)) > limits.perAddressDay) refuse("address");
  }

  const since = bookingDayStart(now);
  const [madeToday, salon] = await Promise.all([
    db.appointment.count({ where: { tenantId: who.tenantId, ...FROM_OUTSIDE, createdAt: { gt: since } } }),
    db.tenant.findUnique({ where: { id: who.tenantId }, select: SALON_CAP_SELECT }),
  ]);
  const cap = capOfSalon(salon, limits);
  if (madeToday >= cap.limit) {
    notice?.("reached", cap);
    // Not "you have reached": she may be booking for the first time.
    refuse("salon", t("appointment.error.salonOnlineBookingsFull"));
  }
  if (madeToday >= cap.warnAt) notice?.("high", cap);

  const email = normalizeClientEmail(who.email);
  const phone = phoneKey(who.phone).length === 9 ? who.phone : null;
  if (!email && !phone) return;
  // Numbers are stored as they were typed at the time ("+34 600 111 222"):
  // the last two digits narrow the query, the comparison is on nine.
  const person = {
    OR: [
      ...(email ? [{ email: clientEmailFilter(email) }] : []),
      ...(phone ? [{ phone: { endsWith: phoneKey(phone).slice(-2) } }] : []),
    ],
  };
  const isHer = (row: { client: { email: string | null; phone: string | null } | null }) =>
    (!!email && normalizeClientEmail(row.client?.email) === email) || (!!phone && samePhone(row.client?.phone, phone));
  const select = { client: { select: { email: true, phone: true } } };

  const today = new Date(now.toISOString().slice(0, 10));
  const pending = await db.appointment.findMany({
    where: {
      tenantId: who.tenantId,
      ...FROM_OUTSIDE,
      status: { in: ["pending", "confirmed"] },
      scheduledDate: { gte: today },
      client: person,
    },
    select,
  });
  if (pending.filter(isHer).length >= limits.perPersonPending) refuse("person, still to come");

  const recent = await db.appointment.findMany({
    where: { ...FROM_OUTSIDE, createdAt: { gt: since }, client: person },
    select,
  });
  if (recent.filter(isHer).length >= limits.perPersonDay) refuse("person, in a day");
}
