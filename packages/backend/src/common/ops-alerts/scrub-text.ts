/**
 * Free text on its way to a log, GlitchTip or an alert email, without
 * people's data: an error message or a stack can quote an email, a phone or
 * a link that opens somebody's booking.
 */
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/** Query and fragment of an address: where the personal data of a link goes. */
const URL_TAIL = /((?:https?:\/\/|\/)[^\s"'<>?#]*)[?#][^\s"'<>]*/g;
/** A signed token: a JWT, a "Cancelar mi cita" link, a feed address. */
const TOKEN = /[A-Za-z0-9_-]{16,}(?:\.[A-Za-z0-9_-]{16,})+/g;
const LONG_ID = /\b[A-Za-z0-9_-]{40,}\b/g;
/** Nine digits or more, with or without separators or prefix. */
const PHONE = /(?<![\w-])\+?\d(?:[ .-]?\d){8,14}(?![\w-])/g;

export function scrubText(text: string | null | undefined, max = 4000): string {
  return String(text ?? "")
    .slice(0, max * 2)
    .replace(EMAIL, "[email]")
    .replace(URL_TAIL, "$1")
    .replace(TOKEN, "[token]")
    .replace(LONG_ID, "[token]")
    .replace(PHONE, "[phone]")
    .slice(0, max);
}
