/**
 * Passing an appointment to another professional: when the panel offers to
 * tell the client, and what it says afterwards.
 */

export interface ClientNotice {
  sent: boolean;
  channel: "email" | "sms" | null;
}

interface VisitPeople {
  professional?: { id?: string | null } | null;
  services?: Array<{ id: string; professional?: { id?: string | null } | null }> | null;
}

/** Who does each service of a visit, as the form opened it. */
export type PeopleBefore = { main: string; rows: Record<string, string> };

const idOf = (p?: { id?: string | null } | null) => (p?.id ? String(p.id) : "");

export function peopleOf(visit: VisitPeople): PeopleBefore {
  return {
    main: idOf(visit.professional),
    rows: Object.fromEntries((visit.services ?? []).map((s) => [s.id, idOf(s.professional)])),
  };
}

/** Somebody else does a service she already had (a service just added or taken off does not count). */
export function peopleChanged(before: PeopleBefore | null, now: VisitPeople): boolean {
  if (!before) return false;
  const rows = (now.services ?? []).filter((s) => s.id in before.rows);
  if (rows.length === 0) return before.main !== "" && before.main !== idOf(now.professional);
  return rows.some((s) => before.rows[s.id] !== idOf(s.professional));
}

/** The message key after saving; null when there was nothing to tell. */
export function clientNoticeKey(notice?: ClientNotice | null): string | null {
  if (!notice) return null;
  if (!notice.sent) return "appointments.notifyChange.notSent";
  return notice.channel === "sms" ? "appointments.notifyChange.sentSms" : "appointments.notifyChange.sentEmail";
}
