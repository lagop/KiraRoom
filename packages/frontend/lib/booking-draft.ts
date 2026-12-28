/**
 * What she had typed in the booking form, for the browser's "back": opening
 * another page of the salon in the same tab and coming back emptied it.
 *
 * Kept in this tab only (sessionStorage), handed back once, only on a return
 * with "back" and within half an hour: the next person at the salon's tablet
 * who opens the page starts with an empty form.
 */
export interface BookingDraft {
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  serviceId: string;
  professionalId: string;
  date: string;
  time: string;
  locationId: string;
  notes: string;
}

const FIELDS: ReadonlyArray<keyof BookingDraft> = [
  "clientName",
  "clientEmail",
  "clientPhone",
  "serviceId",
  "professionalId",
  "date",
  "time",
  "locationId",
  "notes",
];
const MAX_AGE_MS = 30 * 60_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const keyOf = (slug: string) => `kiraroom-booking-draft:${slug}`;

/** Called when the page is left. Nothing typed or chosen: nothing kept. */
export function keepDraft(store: Store, slug: string, draft: BookingDraft, now: number = Date.now()): void {
  const worth = draft.clientName || draft.clientEmail || draft.clientPhone || draft.serviceId;
  if (!worth) {
    store.removeItem(keyOf(slug));
    return;
  }
  store.setItem(keyOf(slug), JSON.stringify({ at: now, ...Object.fromEntries(FIELDS.map((f) => [f, draft[f]])) }));
}

/** What was kept, removed as it is read; null when none, too old or unreadable. */
export function takeDraft(store: Store, slug: string, now: number = Date.now()): BookingDraft | null {
  const raw = store.getItem(keyOf(slug));
  if (!raw) return null;
  store.removeItem(keyOf(slug));
  try {
    const saved = JSON.parse(raw) as Record<string, unknown>;
    if (typeof saved.at !== "number" || now - saved.at > MAX_AGE_MS) return null;
    return Object.fromEntries(
      FIELDS.map((f) => [f, typeof saved[f] === "string" ? (saved[f] as string) : ""]),
    ) as unknown as BookingDraft;
  } catch {
    return null;
  }
}

/** Whether this page load is a return with the browser's back (or forward). */
export function cameBack(): boolean {
  const [nav] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  return nav?.type === "back_forward";
}
