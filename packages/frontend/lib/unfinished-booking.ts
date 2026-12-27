/**
 * A booking she left at Stripe's payment page (browser "back", closed tab):
 * its slot is held for her for half an hour, so trying again at the salon's
 * page said the time was taken, with nothing to go back to. The page keeps
 * where to finish it, on her device only, until the hold runs out.
 *
 * It leads to the booking's own page (/public/cita/<token>), which knows
 * how it really stands: paid, still waiting, or gone.
 */
export interface UnfinishedBooking {
  manageUrl: string;
  /** ISO instant. */
  holdUntil: string;
  serviceName: string;
  /** YYYY-MM-DD and HH:mm, the salon's. */
  date: string;
  time: string;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const keyOf = (slug: string) => `kiraroom-unfinished-booking:${slug}`;

/** Only the booking's page, over https (or http on this machine). */
function safeManageUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    return (u.protocol === "https:" || (local && u.protocol === "http:")) && u.pathname.startsWith("/public/cita/") ? url : null;
  } catch {
    return null;
  }
}

export function rememberUnfinished(slug: string, booking: Partial<UnfinishedBooking>, given?: Store): void {
  if (!safeManageUrl(booking.manageUrl) || !booking.holdUntil) return;
  try {
    // Looked up in here: a browser that forbids storage throws on reading it.
    (given ?? window.localStorage).setItem(keyOf(slug), JSON.stringify(booking));
  } catch {
    // No storage (private window): nothing to come back to, as before.
  }
}

export function unfinishedBooking(store: Store, slug: string, now: number = Date.now()): UnfinishedBooking | null {
  try {
    const raw = store.getItem(keyOf(slug));
    if (!raw) return null;
    const saved = JSON.parse(raw) as UnfinishedBooking;
    if (safeManageUrl(saved?.manageUrl) && Date.parse(saved.holdUntil) > now) return saved;
    store.removeItem(keyOf(slug));
  } catch {
    // Unreadable: as if there were none.
  }
  return null;
}

/** The booking's token, from its page's address: how the server is asked about it. */
export function bookingTokenOf(booking: Pick<UnfinishedBooking, "manageUrl">): string {
  return decodeURIComponent(new URL(booking.manageUrl).pathname.split("/").pop() ?? "");
}

export function forgetUnfinished(store: Store, slug: string): void {
  try {
    store.removeItem(keyOf(slug));
  } catch {
    // Nothing to do.
  }
}
