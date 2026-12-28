const plain = (name: string | null | undefined) =>
  (name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * Whether the name typed in an online booking is another person's than the
 * file it goes to (found by phone or email). First names only, whatever
 * their accents and case, and "Mari" for "Mari Carmen" is the same person.
 */
export function namesSomeoneElse(typed: string | null | undefined, onFile: string | null | undefined): boolean {
  const a = plain(typed);
  const b = plain(onFile);
  if (!a || !b || a === b) return false;
  return !(a.startsWith(`${b} `) || b.startsWith(`${a} `));
}

/** The name an online booking was typed in, when it is somebody else's than the client's; else null. */
export function bookedForName(
  typed: { firstName?: string | null; lastName?: string | null } | null | undefined,
  onFile: string | null | undefined,
): string | null {
  if (!namesSomeoneElse(typed?.firstName, onFile)) return null;
  const name = [typed?.firstName, typed?.lastName].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  return name.slice(0, 100) || null;
}

/**
 * Who the team is told is coming: "Leire Ramos (Itziar Ramos)" when the
 * booking is for somebody else than the client whose record it is on, the
 * client otherwise.
 */
export function visitorLabel(
  appointment: {
    bookedForName?: string | null;
    client?: { firstName?: string | null; lastName?: string | null } | null;
  },
  fallback = "Cliente",
): string {
  const client = [appointment.client?.firstName, appointment.client?.lastName].filter(Boolean).join(" ").trim();
  if (!appointment.bookedForName) return client || fallback;
  return client ? `${appointment.bookedForName} (${client})` : appointment.bookedForName;
}

/** For the client's emails: who the visit is for, when it is not her. */
export function visitorForEmail(appointment: { bookedForName?: string | null }): { bookedForName?: string } {
  return appointment.bookedForName ? { bookedForName: appointment.bookedForName } : {};
}
