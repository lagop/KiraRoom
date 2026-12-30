/**
 * The message the panel shows for a failed API request.
 *
 * Most refusals carry the server's own Spanish message. A route that a role
 * may not call answers with the framework's English default instead
 * ("Forbidden resource", from the roles guard), and pages showed it as it
 * came: a professional who opened a management page read "Forbidden
 * resource". Those defaults are said in Spanish here; any other message
 * the server wrote is kept.
 */

export const FORBIDDEN_MESSAGE = "No tienes permiso para hacer esto. Si lo necesitas, pídeselo a la dirección del salón.";

/** Too many requests in a row: the rate limiter's own answer has no Spanish. */
export const TOO_MANY_REQUESTS_MESSAGE = "Demasiados intentos seguidos. Espera un momento y vuelve a probar.";

/** The answer never arrived: the connection dropped before or after the server did it. */
export const NETWORK_READ_MESSAGE = "No hay conexión con KiraRoom. Comprueba tu internet e inténtalo de nuevo.";
/** The same for a change: it may be saved, so it says so instead of calling it failed. */
export const NETWORK_WRITE_MESSAGE =
  "Se cortó la conexión y no sabemos si llegó a guardarse. Comprueba si ya está hecho antes de repetirlo.";

/** What to say when `fetch` itself fails (the browser's own text is English: "Failed to fetch"). */
export function networkErrorMessage(method: string | undefined): string {
  return !method || method.toUpperCase() === "GET" ? NETWORK_READ_MESSAGE : NETWORK_WRITE_MESSAGE;
}

/** The code of an ApiError whose answer never arrived (its status is 0). */
export const NETWORK_ERROR_CODE = "NETWORK";

/**
 * Whether `body` (the failed answer's JSON) is the API's own refusal. A
 * gateway in between answers with a page, or with nothing.
 */
export function isApiAnswer(body: unknown): boolean {
  const b = body as { statusCode?: unknown; message?: unknown; code?: unknown } | null | undefined;
  return !!b && typeof b === "object" && (typeof b.statusCode === "number" || !!b.message || typeof b.code === "string");
}

/**
 * Whether a failed request may have been done all the same: no answer, or a
 * gateway that gave up waiting for the server's. A 503 the API wrote itself
 * ("No se ha podido iniciar el pago", `answered`) is an answer: nothing was
 * done, and it says why.
 */
export function isLostAnswer(error: unknown): boolean {
  const e = error as { code?: unknown; status?: unknown; answered?: unknown } | null | undefined;
  if (e?.answered === true) return false;
  return e?.code === NETWORK_ERROR_CODE || [502, 503, 504].includes(Number(e?.status));
}

/** The rate limiter's English default ("ThrottlerException: Too Many Requests"). */
const DEFAULT_TOO_MANY = /throttlerexception|too many requests/i;

/** The API's default English refusals: NestJS's 403 and the roles guard's own. */
const DEFAULT_FORBIDDEN = new Set(["Forbidden resource", "Forbidden", "This route is not open to your account"]);

/**
 * `raw` is the body's `message` (a string, or a list from a validation
 * failure); `fallback` what to say when it has none.
 */
export function apiErrorMessage(status: number, raw: unknown, fallback: string): string {
  const message = Array.isArray(raw) ? raw.join(". ") : typeof raw === "string" ? raw.trim() : "";
  if (status === 403 && (!message || DEFAULT_FORBIDDEN.has(message))) return FORBIDDEN_MESSAGE;
  // A 429 the server explained in Spanish (signups, confirmation emails) keeps its message.
  if (status === 429 && (!message || DEFAULT_TOO_MANY.test(message))) return TOO_MANY_REQUESTS_MESSAGE;
  return message || fallback;
}

/** The server's answer to a wrong password, or to an address with no account (backend auth.es.json). */
export const INVALID_CREDENTIALS_MESSAGE = "Email o contraseña incorrectos.";

/**
 * What the sign-in form says when it is refused. The server answers in
 * Spanish; its most common refusal is said in the form's own language.
 */
export function loginErrorText(error: unknown, t: (key: string) => string): string {
  const message = error instanceof Error ? error.message : "";
  if (message === INVALID_CREDENTIALS_MESSAGE) return t("login.invalid_credentials");
  return message || t("common.error");
}
