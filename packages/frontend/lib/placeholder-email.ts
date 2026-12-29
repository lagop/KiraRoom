/**
 * The stand-in address of a record saved without an email (backend
 * common/placeholder-email.ts): nobody typed it and nothing is sent to it,
 * so no screen shows it. "" when there is no real one.
 */
export function shownEmail(email: string | null | undefined): string {
  const value = (email ?? "").trim();
  return /@(?:[^@\s]+\.)?(?:local|localhost|invalid)$/i.test(value) ? "" : value;
}
