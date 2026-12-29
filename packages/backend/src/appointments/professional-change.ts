/**
 * Whether an edit passed a visit to somebody else, and who does it now: what
 * the client is told when the salon leaves "Avisar a la clienta" ticked
 * (AppointmentsService.tellClientOfNewProfessional).
 */

type Person = { firstName?: string | null; lastName?: string | null } | null | undefined;

interface VisitRow {
  serviceId: string;
  professionalId?: string | null;
  status?: string | null;
  serviceName?: string | null;
  service?: { name?: string | null } | null;
  professional?: Person;
}

export interface VisitTeam {
  professionalId?: string | null;
  professional?: Person;
  services?: VisitRow[] | null;
}

const live = (visit: VisitTeam): VisitRow[] => (visit.services ?? []).filter((r) => r.status !== "cancelled");

/** Each service of the visit with whoever does it, in no particular order. A row without anybody is the appointment's own professional's. */
function byService(visit: VisitTeam): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of live(visit)) out.set(r.serviceId, [...(out.get(r.serviceId) ?? []), r.professionalId ?? visit.professionalId ?? ""].sort());
  return out;
}

/**
 * True when a service she already had is done by someone else. Adding or
 * removing a service is another kind of edit, and says nothing here.
 */
export function professionalChanged(before: VisitTeam, after: VisitTeam): boolean {
  const was = byService(before);
  const now = byService(after);
  if (was.size === 0 || now.size === 0) return (before.professionalId ?? "") !== (after.professionalId ?? "");
  for (const [serviceId, professionals] of now) {
    const old = was.get(serviceId);
    if (old && old.length === professionals.length && old.join() !== professionals.join()) return true;
  }
  return false;
}

const nameOf = (p: Person): string => `${p?.firstName ?? ""} ${p?.lastName ?? ""}`.trim();

/** "Ana Ruiz", or with several in the visit "Ana Ruiz (Corte), Eva Sanz (Color)". Null when nobody is named. */
export function visitTeamText(visit: VisitTeam): string | null {
  const rows = live(visit)
    .map((r) => ({
      name: nameOf(r.professionalId ? r.professional : visit.professional),
      service: r.serviceName || r.service?.name || "",
    }))
    .filter((r) => r.name);
  const names = [...new Set(rows.map((r) => r.name))];
  if (names.length === 0) return nameOf(visit.professional) || null;
  if (names.length === 1) return names[0];
  return rows.map((r) => (r.service ? `${r.name} (${r.service})` : r.name)).join(", ");
}
