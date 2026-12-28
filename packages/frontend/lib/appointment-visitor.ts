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
