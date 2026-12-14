/**
 * A professional's login to the panel, as the team screen shows and manages
 * it (backend: AdminProfessionalsService.grantPanelAccess). Pure, tested in
 * panel-access.spec.ts.
 */
import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");
export type PanelAccess =
  | { status: "none" }
  | { status: "owner"; email: string }
  | { status: "active" | "revoked"; email: string; lastLoginAt?: string | null };

/** Same minimum as signing in. */
export const MIN_PASSWORD = 8;

export function panelAccessText(access: PanelAccess | undefined, t: Translate = es): string {
  switch (access?.status) {
    case "active":
      return access.lastLoginAt
        ? t("libTexts.panelAccess.lastLogin", {
            email: access.email,
            date: new Date(access.lastLoginAt).toLocaleDateString(t("libTexts.locale"), {
              day: "numeric",
              month: "short",
            }),
          })
        : t("libTexts.panelAccess.neverLoggedIn", { email: access.email });
    case "revoked":
      return t("libTexts.panelAccess.revoked");
    case "owner":
      return t("libTexts.panelAccess.owner");
    default:
      return t("libTexts.panelAccess.none");
  }
}

/** Why the first password cannot be used yet, or null. */
export function passwordProblem(password: string, confirm: string, t: Translate = es): string | null {
  if (password.length < MIN_PASSWORD) return t("libTexts.panelAccess.passwordMin", { min: MIN_PASSWORD });
  if (password !== confirm) return t("libTexts.panelAccess.passwordMismatch");
  return null;
}

/** What the professional is told, so the owner can pass it on. */
export function accessInstructions(email: string, loginUrl: string, t: Translate = es): string {
  return [
    t("libTexts.panelAccess.instructions1"),
    t("libTexts.panelAccess.instructions2", { loginUrl, email }),
    t("libTexts.panelAccess.instructions3"),
  ].join("\n");
}
