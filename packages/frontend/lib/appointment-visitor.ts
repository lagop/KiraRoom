/**
 * Who is coming to an appointment, for the team: "Leire Ramos (Itziar Ramos)"
 * when an online booking was made for somebody else than the client whose
 * record it is on (a mother's for her daughter), the client otherwise. The
 * server says it the same way (backend appointments/booked-for.ts).
 */
export interface AppointmentVisitor {
  bookedForName?: string | null;
  client?: string | { firstName?: string | null; lastName?: string | null } | null;
}

export function visitorName(apt: AppointmentVisitor, fallback = ""): string {
  const client =
    typeof apt.client === "string"
      ? apt.client
      : [apt.client?.firstName, apt.client?.lastName].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  if (!apt.bookedForName) return client || fallback;
  return client ? `${apt.bookedForName} (${client})` : apt.bookedForName;
}

/** A visit's services as the lists of the panel bring them. */
export interface VisitServices {
  service?: { name?: string | null } | null;
  professional?: { firstName?: string | null; lastName?: string | null } | null;
  services?: Array<{
    status?: string | null;
    service?: { name?: string | null } | null;
    professional?: { firstName?: string | null; lastName?: string | null } | null;
  }> | null;
}

/** Every service of the visit, "Corte + Peinado", as its receipt says; the till named only the first. */
export function visitServiceNames(apt: VisitServices, fallback = ""): string {
  const names = (apt.services ?? [])
    .filter((row) => row.status !== "cancelled")
    .map((row) => row.service?.name)
    .filter((name): name is string => !!name);
  return names.length > 0 ? names.join(" + ") : apt.service?.name || fallback;
}

/** Everyone who does part of the visit, each once: "Inés Vega, Pau Ruiz". */
export function visitProfessionalNames(apt: VisitServices): string {
  const nameOf = (p: VisitServices["professional"]) => [p?.firstName, p?.lastName].filter(Boolean).join(" ").trim();
  const rows = (apt.services ?? []).filter((row) => row.status !== "cancelled").map((row) => nameOf(row.professional) || nameOf(apt.professional));
  const names = [...new Set(rows.length > 0 ? rows : [nameOf(apt.professional)])].filter(Boolean);
  return names.join(", ");
}
