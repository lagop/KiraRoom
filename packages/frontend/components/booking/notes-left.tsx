import type { Translate } from "@/lib/translate";

/** The longest comment a client can leave when booking. */
export const BOOKING_NOTES_MAX = 500;

/** From how close to the limit the characters left are shown. */
const SHOW_FROM = 100;

/** "Te quedan 40 caracteres", near the limit: a longer text used to be cut without a word. */
export function NotesLeft({ id, length, t }: { id: string; length: number; t: Translate }) {
  const left = Math.max(0, BOOKING_NOTES_MAX - length);
  return (
    <p id={id} role="status" className={left === 0 ? "mt-1 text-xs text-amber-700" : "mt-1 text-xs text-gray-500"}>
      {left === 0
        ? t("bookingPublic.notes_full", { max: BOOKING_NOTES_MAX })
        : left <= SHOW_FROM
          ? t("bookingPublic.notes_left", { count: left })
          : null}
    </p>
  );
}
