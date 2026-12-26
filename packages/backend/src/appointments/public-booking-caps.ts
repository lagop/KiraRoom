import { HttpException, HttpStatus, Logger } from "@nestjs/common";
import { createHmac } from "crypto";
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
 * - per salon: bookings from its page and widget in a day.
 *
 * Env: PUBLIC_BOOKINGS_PER_ADDRESS_SALON_DAY, PUBLIC_BOOKINGS_PER_ADDRESS_DAY,
 * PUBLIC_BOOKINGS_PER_PERSON_PENDING, PUBLIC_BOOKINGS_PER_PERSON_DAY,
 * PUBLIC_BOOKINGS_PER_SALON_DAY. The panel and the chat receptionist, which
 * has its own limits, do not pass through here.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const logger = new Logger("PublicBookingCaps");

export interface PublicBookingLimits {
  perAddressSalonDay: number;
  perAddressDay: number;
  perPersonPending: number;
  perPersonDay: number;
  perSalonDay: number;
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
  };
}

export class PublicBookingLimitException extends HttpException {
  constructor() {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: "PUBLIC_BOOKING_LIMIT",
        message: t("appointment.error.tooManyOnlineBookings"),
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

/** Throws a 429 when this booking goes over a cap. The log names the cap and the salon, nobody's details. */
export async function assertPublicBookingAllowed(
  db: { appointment: { count(args: any): Promise<number>; findMany(args: any): Promise<any[]> } },
  redis: Pick<RedisService, "increment"> | undefined,
  who: Booker,
  limits: PublicBookingLimits = publicBookingLimits(),
  now: Date = new Date(),
): Promise<void> {
  const refuse = (cap: string): never => {
    logger.warn(`Public booking refused in salon ${who.tenantId}: ${cap} cap reached`);
    throw new PublicBookingLimitException();
  };

  if (who.ip && redis) {
    const day = now.toISOString().slice(0, 10);
    const address = createHmac("sha256", process.env.JWT_SECRET || "kiraroom")
      .update(`public-booking-ip|${addressKey(who.ip)}`)
      .digest("base64url");
    if ((await redis.increment(`pubbook:${day}:${address}:${who.tenantId}`, 90_000)) > limits.perAddressSalonDay) {
      refuse("address in this salon");
    }
    if ((await redis.increment(`pubbook:${day}:${address}`, 90_000)) > limits.perAddressDay) refuse("address");
  }

  const since = new Date(now.getTime() - DAY_MS);
  const fromOutside = { source: { in: ["online", "widget"] as const } };
  const madeToday = await db.appointment.count({
    where: { tenantId: who.tenantId, ...fromOutside, createdAt: { gt: since } },
  });
  if (madeToday >= limits.perSalonDay) refuse("salon");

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
      ...fromOutside,
      status: { in: ["pending", "confirmed"] },
      scheduledDate: { gte: today },
      client: person,
    },
    select,
  });
  if (pending.filter(isHer).length >= limits.perPersonPending) refuse("person, still to come");

  const recent = await db.appointment.findMany({
    where: { ...fromOutside, createdAt: { gt: since }, client: person },
    select,
  });
  if (recent.filter(isHer).length >= limits.perPersonDay) refuse("person, in a day");
}
