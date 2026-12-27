import { UserRole } from "@prisma/client";

/** The email the wizard writes for a professional without one (the column is required). */
const PLACEHOLDER_EMAIL = /@placeholder\.local$/i;

const plain = (s?: string | null) =>
  (s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

type Db = {
  user: { findFirst: (args: any) => Promise<any> };
  professional: { findFirst: (args: any) => Promise<any> };
};

/**
 * The owner's account, when the professional being saved is the owner
 * herself and no other record is linked to it: her email, or -- the
 * wizard's first professional, saved without one -- her first name.
 *
 * The record was never linked, so the till told an owner who works the
 * chair that she "had no professional record" and made her choose who did
 * each service, and her own agenda did not know her. A staff account is
 * never linked here: that login is given on purpose (grantPanelAccess).
 */
export async function ownerAccountFor(
  db: Db,
  tenantId: string,
  professional: { email?: string | null; firstName?: string | null },
): Promise<string | null> {
  const owner = await db.user.findFirst({
    where: { tenantId, role: UserRole.owner, isActive: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, email: true, firstName: true },
  });
  if (!owner) return null;
  const email = plain(professional.email);
  const byEmail = !!email && email === plain(owner.email);
  const byName =
    PLACEHOLDER_EMAIL.test(email) && !!plain(owner.firstName) && plain(owner.firstName) === plain(professional.firstName);
  if (!byEmail && !byName) return null;
  // The name alone says so only for the salon's first professional.
  const other = await db.professional.findFirst({
    where: byEmail ? { userId: owner.id } : { tenantId },
    select: { id: true },
  });
  return other ? null : owner.id;
}
