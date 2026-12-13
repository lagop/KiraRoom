import { Transform } from "class-transformer";
import { ValidationArguments, registerDecorator } from "class-validator";
import { WorkingHoursEntry, clockOf, minutesOf } from "../appointments/working-hours";
import { clientText as t } from "../translations/client-texts";

/**
 * A professional's weekly schedule as the API accepts it.
 *
 * `workingHours` used to be `any[]` on every create and update DTO: whatever
 * arrived was stored, and availability then read it. A shift ending before it
 * started, a day called "lunes" or two overlapping afternoons were saved
 * without a word, and the professional quietly stopped being bookable that
 * day (working-hours.ts skips what it cannot read). Now the body is refused
 * with the reason, in the words the salon reads, before anything is written.
 *
 * Several entries for the same day are separate shifts (jornada partida). The
 * value is normalised before it is stored: weekday names in lower case, times
 * as "HH:MM", Monday first and each day's shifts by start time, and nothing
 * but `day`, `openTime` and `closeTime` on each entry.
 */

/** Monday first: how a salon reads its own week, and how it is stored. */
const WEEK = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

const DAY_ES: Record<string, string> = {
  monday: t("professional.day.monday"),
  tuesday: t("professional.day.tuesday"),
  wednesday: t("professional.day.wednesday"),
  thursday: t("professional.day.thursday"),
  friday: t("professional.day.friday"),
  saturday: t("professional.day.saturday"),
  sunday: t("professional.day.sunday"),
};

/** Three shifts a day, every day: more than any salon has asked for. */
export const MAX_WORKING_HOURS_ENTRIES = 21;

function isEntryShaped(e: unknown): e is WorkingHoursEntry {
  return (
    !!e &&
    typeof e === "object" &&
    !Array.isArray(e) &&
    typeof (e as WorkingHoursEntry).day === "string" &&
    typeof (e as WorkingHoursEntry).openTime === "string" &&
    typeof (e as WorkingHoursEntry).closeTime === "string"
  );
}

/**
 * Why `value` is not a schedule we can store, or null when it is. Run on the
 * normalised value, so "Monday" and "9:00" have already become "monday" and
 * "09:00" by the time they get here.
 */
export function workingHoursProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return t("professional.hours.notList");
  if (value.length > MAX_WORKING_HOURS_ENTRIES) {
    return t("professional.hours.tooMany", { max: MAX_WORKING_HOURS_ENTRIES });
  }

  const byDay = new Map<string, Array<{ start: number; end: number }>>();
  for (const entry of value) {
    if (!isEntryShaped(entry)) {
      return t("professional.hours.entryShape");
    }
    const day = entry.day.trim().toLowerCase();
    if (!WEEK.includes(day)) return t("professional.hours.dayInvalid", { day: entry.day });
    const start = minutesOf(entry.openTime);
    const end = minutesOf(entry.closeTime);
    if (start === null) return t("professional.hours.timeInvalid", { time: entry.openTime });
    if (end === null) return t("professional.hours.timeInvalid", { time: entry.closeTime });
    if (end <= start) {
      return t("professional.hours.endsBeforeStart", { day: DAY_ES[day], end: clockOf(end), start: clockOf(start) });
    }
    byDay.set(day, [...(byDay.get(day) ?? []), { start, end }]);
  }

  for (const [day, shifts] of byDay) {
    const sorted = [...shifts].sort((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      // Touching is fine (10:00–14:00 then 14:00–18:00); overlapping is not:
      // it is almost always a typo, and which one was meant is not ours to guess.
      if (cur.start < prev.end) {
        return t("professional.hours.overlap", {
          day: DAY_ES[day],
          firstStart: clockOf(prev.start),
          firstEnd: clockOf(prev.end),
          secondStart: clockOf(cur.start),
          secondEnd: clockOf(cur.end),
        });
      }
    }
  }
  return null;
}

/**
 * The stored form of a schedule: see the header. Anything that does not look
 * like a list of entries is returned as it came, for `workingHoursProblem` to
 * refuse with a reason rather than be silently "fixed" here.
 */
export function normalizeWorkingHours(value: unknown): unknown {
  if (!Array.isArray(value) || !value.every(isEntryShaped)) return value;
  const entries = value.map((e) => {
    const start = minutesOf(e.openTime);
    const end = minutesOf(e.closeTime);
    return {
      day: e.day.trim().toLowerCase(),
      openTime: start === null ? e.openTime : clockOf(start),
      closeTime: end === null ? e.closeTime : clockOf(end),
    };
  });
  const rank = (day: string) => {
    const i = WEEK.indexOf(day);
    return i === -1 ? WEEK.length : i;
  };
  return entries.sort(
    (a, b) =>
      rank(a.day) - rank(b.day) ||
      (minutesOf(a.openTime) ?? 0) - (minutesOf(b.openTime) ?? 0),
  );
}

/**
 * The salon's pre-shifts `{ open, close }` pair as the week it always meant:
 * every day, those hours. Anything else is returned as it came. The times are
 * copied as sent, so a bad one is refused by workingHoursProblem with its
 * reason rather than dropped here.
 */
export function weekFromOpeningPair(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const { open, close } = value as { open?: unknown; close?: unknown };
  if (typeof open !== "string" || typeof close !== "string") return value;
  return WEEK.map((day) => ({ day, openTime: open, closeTime: close }));
}

/**
 * For a DTO's `workingHours`: normalise, then refuse with the reason. Pair it
 * with `@IsOptional()` -- leaving the schedule out of an update keeps it.
 *
 * `legacyOpeningPair` is for the salon's own hours (Tenant.openingHours):
 * clients that still send the old single `{ open, close }` get it stored as
 * the same week in the list format.
 */
export function IsWorkingHours(opts: { legacyOpeningPair?: boolean } = {}): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    Transform(({ value }) =>
      normalizeWorkingHours(opts.legacyOpeningPair ? weekFromOpeningPair(value) : value),
    )(target, propertyKey);
    registerDecorator({
      name: "isWorkingHours",
      target: target.constructor,
      propertyName: propertyKey as string,
      validator: {
        validate: (value: unknown) => workingHoursProblem(value) === null,
        defaultMessage: (args?: ValidationArguments) =>
          workingHoursProblem(args?.value) ?? t("professional.hours.invalid"),
      },
    });
  };
}
