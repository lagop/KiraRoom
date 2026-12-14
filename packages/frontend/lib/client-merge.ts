/**
 * "Fusionar con otra clienta" on the client file: what the two records look
 * like side by side and what the kept one will have afterwards. The server
 * (POST /admin/clients/:id/merge) does the merge; this only previews it the
 * same way: the kept record's details stay, an empty one is taken from the
 * other record, visits add up, and the other record is deleted.
 */
import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");

export interface MergeSide {
  id: string;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  taxId?: string | null;
  status: "active" | "inactive" | "blocked" | string;
  createdAt?: string | null;
  /** From the list (GET /admin/clients). */
  _count?: { appointments: number };
  /** From the client file (GET /clients/:id), capped at 100. */
  appointments?: unknown[];
}

export interface MergePreviewRow {
  label: string;
  kept: string;
  other: string;
  result: string;
  /** The kept record had nothing here and takes the other's. */
  filled: boolean;
}

const STATUSES = ["active", "inactive", "blocked"];
const statusLabel = (status: string, t: Translate) =>
  STATUSES.includes(status) ? t(`libTexts.clientMerge.status.${status}`) : status;

const EMPTY = "—";

function text(value: string | null | undefined): string {
  return value && value.trim() ? value.trim() : "";
}

function appointmentsOf(side: MergeSide): number {
  return side._count?.appointments ?? side.appointments?.length ?? 0;
}

function day(value: string | null | undefined, t: Translate): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(t("libTexts.locale"), { year: "numeric", month: "short", day: "numeric" });
}

export function fullName(side: Pick<MergeSide, "firstName" | "lastName">): string {
  return `${side.firstName ?? ""} ${side.lastName ?? ""}`.trim();
}

/** The rows of the side-by-side table. */
export function mergePreviewRows(kept: MergeSide, other: MergeSide, t: Translate = es): MergePreviewRow[] {
  const label = (key: string) => t(`libTexts.clientMerge.rows.${key}`);
  const fillable = (label: string, a: string, b: string): MergePreviewRow => ({
    label,
    kept: a || EMPTY,
    other: b || EMPTY,
    result: a || b || EMPTY,
    filled: !a && !!b,
  });
  const keptSince = kept.createdAt ?? null;
  const otherSince = other.createdAt ?? null;
  const since =
    keptSince && otherSince ? (new Date(otherSince) < new Date(keptSince) ? otherSince : keptSince) : keptSince ?? otherSince;
  return [
    { label: label("name"), kept: fullName(kept), other: fullName(other), result: fullName(kept), filled: false },
    fillable(label("email"), text(kept.email), text(other.email).toLowerCase()),
    fillable(label("phone"), text(kept.phone), text(other.phone)),
    fillable(label("taxId"), text(kept.taxId), text(other.taxId)),
    {
      label: label("status"),
      kept: statusLabel(kept.status, t),
      other: statusLabel(other.status, t),
      result: statusLabel(kept.status, t),
      filled: false,
    },
    {
      label: label("appointments"),
      kept: String(appointmentsOf(kept)),
      other: String(appointmentsOf(other)),
      result: String(appointmentsOf(kept) + appointmentsOf(other)),
      filled: false,
    },
    {
      label: label("since"),
      kept: day(keptSince, t) || EMPTY,
      other: day(otherSince, t) || EMPTY,
      result: day(since, t) || EMPTY,
      filled: false,
    },
  ];
}

/**
 * Why the server would refuse this merge, in the words it uses, or null.
 * Shown before asking for confirmation, with the way out (swap the sides).
 */
export function mergeRefusal(kept: MergeSide, other: MergeSide, t: Translate = es): string | null {
  if (kept.id === other.id) return t("libTexts.clientMerge.same");
  // As the server's client-anonymize.ts leaves a record.
  if ([kept, other].some((s) => s.status === "inactive" && s.firstName === "Clienta" && s.lastName === "anonimizada")) {
    return t("libTexts.clientMerge.anonymised");
  }
  if (kept.status === "inactive") {
    return t("libTexts.clientMerge.keptInactive");
  }
  if (other.status === "blocked" && kept.status !== "blocked") {
    return t("libTexts.clientMerge.blockedLost");
  }
  return null;
}
