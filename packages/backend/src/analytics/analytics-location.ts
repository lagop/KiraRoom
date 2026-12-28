/**
 * Analítica for one location (Empresa, D12): which appointments and till
 * lines belong to it.
 *
 * An appointment belongs to the location it was booked at. Older rows of
 * professionals with several locations have none, and then the location is
 * where the professional works (their only active location, or their primary
 * one): the same rule as Multi-local's consolidated report
 * (multi-location/consolidated-report.ts), so both screens give one location
 * the same figures.
 *
 * Till sales have no location: a service or a product sold at the till
 * belongs to the location of the professional it was sold by.
 *
 * What cannot be placed (a product nobody was put on, a professional with no
 * location, visits from before a new location was added) is under "Sin
 * local" (NO_LOCATION), so the locations and it add up to the salon's total.
 */

import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { LocationLink, historyStart, homeLocations } from "../multi-location/consolidated-report";
import { clientText as t } from "../translations/client-texts";

export interface LocationScope {
  locationId: string;
  name: string;
  /** Professionals whose home is this location (homeLocations). */
  professionalIds: string[];
  /** A new location: what does not say where it was counts here only from this day (historyStart). */
  since?: Date;
  /** Only in "Sin local": who has a home somewhere, and from which day (undefined: always). */
  placed?: Array<{ professionalId: string; since?: Date }>;
}

/** `locationId` for what belongs to none of the locations ("Sin local"). */
export const NO_LOCATION = "none";

interface ScopeLocation {
  id: string;
  name: string;
  hasPriorHistory?: boolean;
  createdAt?: Date;
}

/** The scope of `location`, from the salon's professional-location links. */
export function locationScopeOf(
  location: ScopeLocation,
  links: ReadonlyArray<LocationLink>,
  activeLocationIds: ReadonlyArray<string>,
): LocationScope {
  // A closed location still has its history: it counts as active here.
  const homes = homeLocations(links, new Set([...activeLocationIds, location.id]));
  const professionalIds = [...homes].filter(([, loc]) => loc === location.id).map(([id]) => id).sort();
  const since = historyStart(location);
  return { locationId: location.id, name: location.name, professionalIds, ...(since ? { since } : {}) };
}

/** "Sin local": what is in the scope of none of the salon's locations, open or closed. */
export function noLocationScopeOf(
  name: string,
  locations: ReadonlyArray<ScopeLocation & { isActive: boolean }>,
  links: ReadonlyArray<LocationLink>,
): LocationScope {
  const active = locations.filter((l) => l.isActive).map((l) => l.id);
  const placed = new Map<string, Date | undefined>();
  for (const location of locations) {
    const scope = locationScopeOf(location, links, active);
    for (const id of scope.professionalIds) {
      const known = placed.get(id);
      const always = (placed.has(id) && !known) || !scope.since;
      placed.set(id, always ? undefined : known && known < scope.since! ? known : scope.since);
    }
  }
  return {
    locationId: NO_LOCATION,
    name,
    professionalIds: [],
    placed: [...placed].map(([professionalId, since]) => ({ professionalId, ...(since ? { since } : {}) })),
  };
}

/** The professionals who count at the scope: its own, or in "Sin local" those with no home. */
export function professionalLocationWhere(scope: LocationScope | undefined): Record<string, unknown> {
  if (!scope) return {};
  if (scope.placed) return { id: { notIn: scope.placed.map((p) => p.professionalId) } };
  return { id: { in: scope.professionalIds } };
}

/** The rows with no location that fall in the scope, by their professional and the day in `dateField`. */
function unplacedRows(scope: LocationScope, dateField: "scheduledDate" | "createdAt"): Array<Record<string, unknown>> {
  if (scope.placed) {
    return [
      { professionalId: { notIn: scope.placed.map((p) => p.professionalId) } },
      ...scope.placed
        .filter((p) => p.since)
        .map((p) => ({ professionalId: p.professionalId, [dateField]: { lt: p.since } })),
    ];
  }
  return [
    { professionalId: { in: scope.professionalIds }, ...(scope.since ? { [dateField]: { gte: scope.since } } : {}) },
  ];
}

/**
 * Whether an appointment already read is in the scope: the in-memory twin of
 * appointmentLocationWhere.
 */
export function inLocation(
  apt: { locationId?: string | null; professionalId?: string | null; scheduledDate?: Date | string | null },
  scope: LocationScope | undefined,
): boolean {
  if (!scope) return true;
  if (apt.locationId) return apt.locationId === scope.locationId;
  const day = apt.scheduledDate ? new Date(apt.scheduledDate) : null;
  if (scope.placed) {
    const home = scope.placed.find((p) => p.professionalId === apt.professionalId);
    return !home || !!(home.since && day && day < home.since);
  }
  if (!apt.professionalId || !scope.professionalIds.includes(apt.professionalId)) return false;
  return !(scope.since && day && day < scope.since);
}

/**
 * The Prisma filter for the appointments of a scope (none without one): booked
 * at the location, or with no location and a professional who works there.
 */
export function appointmentLocationWhere(scope: LocationScope | undefined): Record<string, unknown> {
  if (!scope) return {};
  const unplaced = unplacedRows(scope, "scheduledDate").map((row) => ({ locationId: null, ...row }));
  return { OR: scope.placed ? unplaced : [{ locationId: scope.locationId }, ...unplaced] };
}

/**
 * The till lines of a scope: the products and services its professionals
 * sold; in "Sin local", also those with nobody on them. Without a scope,
 * every product and service line.
 */
export function tillLocationWhere(
  scope: LocationScope | undefined,
  kinds: ReadonlyArray<string>,
): Record<string, unknown> {
  const ofKind = { kind: { in: [...kinds] } };
  if (!scope) return ofKind;
  const rows = unplacedRows(scope, "createdAt");
  // An AND: the callers add their own `createdAt` for the period.
  return { ...ofKind, AND: [{ OR: scope.placed ? [{ professionalId: null }, ...rows] : rows }] };
}

/** A location id as the API takes it: a UUID. */
export function isLocationId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/**
 * The scope a request asks for with `locationId` (Analítica and its exports):
 * none without one; a 400 for a malformed id, a 403 when the plan has no
 * per-location reports (consolidated_reports, Empresa), a 404 when the
 * location is not this salon's (`locationScope` throws it).
 */
export async function requestedLocationScope(
  tenantId: string,
  locationId: string | undefined,
  deps: {
    hasLocationFilter: (tenantId: string) => Promise<boolean>;
    locationScope: (tenantId: string, locationId: string) => Promise<LocationScope>;
  },
  planMessage: string,
): Promise<LocationScope | undefined> {
  if (locationId === undefined || locationId === "") return undefined;
  if (typeof locationId !== "string" || (locationId !== NO_LOCATION && !isLocationId(locationId))) {
    throw new BadRequestException(t("analytics.error.locationInvalid"));
  }
  if (!(await deps.hasLocationFilter(tenantId))) {
    throw new ForbiddenException({
      code: "FEATURE_NOT_IN_PLAN",
      message: planMessage,
      upgradeUrl: "/dashboard/billing",
    });
  }
  return deps.locationScope(tenantId, locationId);
}
