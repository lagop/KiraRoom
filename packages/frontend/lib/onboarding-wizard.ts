/**
 * The onboarding wizard's week, and when it is sent.
 *
 * Invited owners used to land on /dashboard/onboarding (now "Más ajustes"). Its
 * editor used to start at Monday-Friday 09:00-19:00 whatever the salon had
 * saved, and "Guardar y empezar" always sent it: the salon was left closed
 * on Saturdays and after 19:00, and online booking stopped offering those
 * hours. Now the editor starts from the saved week, and the week is sent
 * only when the owner changed it, or when the salon has none yet.
 */
import { WEEK_DAYS, type WeeklySchedule } from "./weekly-schedule";
import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");

export interface WizardHoursEntry {
  day: string;
  openTime: string;
  closeTime: string;
}

export function wizardHoursToSend(
  week: WizardHoursEntry[],
  touched: boolean,
  hasSavedHours: boolean,
): WizardHoursEntry[] | undefined {
  if (hasSavedHours && !touched) return undefined;
  // A week with no open day stores nothing (the server skips it), as before.
  return week.length > 0 ? week : undefined;
}

/** Just what the checklist and the host read from GET /onboarding/state. */
export interface OnboardingStateLike {
  currentStep: number;
  checklistDismissed: boolean;
  finishedAt: string | null;
  steps: Record<string, { status: string } | undefined>;
  defs: Array<{ key: string; group: string }>;
}

/** The optional checklist steps still to do (neither done nor skipped). */
export function pendingChecklistSteps(state: OnboardingStateLike): number {
  return state.defs.filter((d) => {
    if (d.group !== "checklist_optional") return false;
    const s = state.steps[d.key];
    return !s || s.status === "pending";
  }).length;
}

/**
 * Nothing left to show: the required steps are done and the checklist was
 * closed or has nothing pending. The panel then stops asking the server
 * (I13): it used to every 30 s, in every tab, for ever, and each request ran
 * every detector and wrote to the database.
 */
export function onboardingSettled(state: OnboardingStateLike | null | undefined): boolean {
  if (!state) return false;
  if (!state.finishedAt) return false;
  return state.checklistDismissed || pendingChecklistSteps(state) === 0;
}

/**
 * Whether the checklist starts open. Never on its own since 2026-12-09: on
 * Inicio it covered the «Primeros pasos» card, the new salon's guide, so it
 * starts folded (the pill with the count of what is left) everywhere and
 * opens when clicked. The arguments stay for its callers.
 */
export function checklistStartsOpen(_pathname: string | null, _foldedBefore: boolean): boolean {
  return false;
}

/** Screens whose own buttons sit where the pill floats: the calendars and the till. */
export function checklistHiddenOn(pathname: string | null): boolean {
  return /^\/dashboard\/(calendar|appointments|pos)(\/|$)/.test(pathname ?? "");
}

/** "Restaurar checklist" only when restoring it would show something. */
export function showChecklistRestore(state: OnboardingStateLike): boolean {
  return state.checklistDismissed && pendingChecklistSteps(state) > 0;
}

/**
 * Whether the full-screen 3-step overlay is shown. Not while the salon is
 * read-only: every "Guardar y continuar" would fail and the overlay hid the
 * way to Facturación, so the salon was locked in; the read-only banner with
 * its Facturación link shows instead. Not while KiraRoom staff impersonate
 * the salon either: it covered the "Exit impersonation" banner (O3).
 */
export function showLinearOverlay(args: {
  finishedAt: string | null;
  currentStep: number;
  linearSteps: number;
  readOnly: boolean;
  impersonating: boolean;
}): boolean {
  if (args.readOnly || args.impersonating) return false;
  return !args.finishedAt && args.currentStep < args.linearSteps;
}

/** "YYYY-MM-DD" today on the salon's clock: the test booking's earliest day (O12). */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  try {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** What is wrong with a custom service before it is sent, in Spanish; null when fine (O14). */
export function customServiceProblem(
  s: { name: string; durationMinutes: number; price: number },
  t: Translate = es,
): string | null {
  if (!s.name.trim()) return null; // an empty row is left out, not refused
  const name = s.name.trim();
  if (!Number.isInteger(s.durationMinutes) || s.durationMinutes < 5) {
    return t("libTexts.onboardingWizard.durationTooShort", { name });
  }
  if (s.durationMinutes > 1440) return t("libTexts.onboardingWizard.durationTooLong", { name });
  if (!Number.isFinite(s.price) || s.price < 0) return t("libTexts.onboardingWizard.negativePrice", { name });
  return null;
}

/**
 * The wizard's closing screen, from what the server says was saved (O4): it
 * said "¡Tu salón está listo! Ya puedes empezar a recibir reservas" even when
 * nothing had been created, and hid why the test booking was not.
 */
export function wizardOutcome(
  res: { saved?: { services: number; hours: boolean; appointment: boolean }; skipped?: { appointment: string | null } },
  ready: { hasServices: boolean; hasStaff: boolean; hasWorkingHours: boolean },
  t: Translate = es,
): { title: string; lines: string[]; warning: string | null; readyForBookings: boolean } {
  const k = (key: string, params?: Record<string, unknown>) => t(`libTexts.onboardingWizard.${key}`, params);
  const saved = res.saved ?? { services: 0, hours: false, appointment: false };
  const lines: string[] = [];
  if (saved.services === 1) lines.push(k("servicesOne"));
  else if (saved.services > 1) lines.push(k("servicesMany", { count: saved.services }));
  if (saved.hours) lines.push(k("hoursSaved"));
  if (saved.appointment) lines.push(k("testBooked"));
  let warning: string | null = null;
  if (res.skipped?.appointment === "no_staff") {
    warning = k("noStaff");
  } else if (res.skipped?.appointment === "no_service") {
    warning = k("noService");
  }
  const readyForBookings =
    (ready.hasServices || saved.services > 0) && ready.hasStaff && (ready.hasWorkingHours || saved.hours);
  const nothing = lines.length === 0;
  return {
    title: nothing ? k("nothingSaved") : readyForBookings ? k("readyTitle") : k("savedTitle"),
    lines,
    warning,
    readyForBookings,
  };
}

/**
 * D10: the salon's opening hours proposed in the overlay's last step: the
 * first professional's week, or Monday to Saturday 09:00 to 20:00 when that
 * week has no working day. A copy: editing one does not change the other.
 */
export function salonHoursFromProfessional(pro: WeeklySchedule | null | undefined): WeeklySchedule {
  const works = pro && WEEK_DAYS.some(({ key }) => pro[key]?.works && pro[key].shifts.length > 0);
  const week = {} as WeeklySchedule;
  for (const { key } of WEEK_DAYS) {
    if (works && pro) {
      week[key] = { works: pro[key].works, shifts: pro[key].shifts.map((s) => ({ ...s })) };
    } else {
      const open = key !== "sunday";
      week[key] = { works: open, shifts: open ? [{ start: "09:00", end: "20:00" }] : [] };
    }
  }
  return week;
}

// ─── Onboarding improvements (2026-12-09) ──────────────────────────

/**
 * The completion card ("¡Tu salón ya puede recibir reservas!") is shown only
 * to a salon that finished the wizard in this browser session: the host saw
 * the wizard pending and then sees it finished. A reload starts with
 * `sawPending` false, so a salon that is already done never sees it again.
 *
 * Fed each new onboarding state; returns the next `sawPending` and whether
 * the card opens now (once: `sawPending` is reset when it does).
 */
export function completionCardStep(
  sawPending: boolean,
  state: { wizardPending: boolean; finishedAt: string | null },
): { sawPending: boolean; open: boolean } {
  if (state.wizardPending) return { sawPending: true, open: false };
  if (sawPending && state.finishedAt) return { sawPending: false, open: true };
  return { sawPending, open: false };
}

/**
 * Pages the wizard may send the salon to that the full-screen overlay must
 * not cover: today the importer, reached from step 2 ("¿Vienes de otro
 * programa? Importa tus servicios"). A small bar takes the salon back.
 */
export const WIZARD_IMPORT_HREF = "/dashboard/clients/import?tipo=servicios";

export function overlayUncoveredRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const path = pathname.split("?")[0].replace(/\/+$/, "");
  return path === "/dashboard/clients/import";
}

const POSTAL_CODE_RE = /^\d{5}$/;
const CONTACT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Step 1's checks, in Spanish; null when it can be saved. The logo, the
 * postcode and the contact email are optional: a postcode that is written
 * must still be 5 digits (it decides IGIC/IPSI), and an email that is
 * written must look like one.
 */
export function workspaceBusinessProblem(
  f: {
    name: string;
    street: string;
    city: string;
    phone: string;
    postalCode: string;
    email: string;
  },
  t: Translate = es,
): string | null {
  if (!f.name.trim() || !f.street.trim() || !f.city.trim() || !f.phone.trim()) {
    return t("libTexts.onboardingWizard.fillBusiness");
  }
  const postal = f.postalCode.replace(/\s+/g, "");
  if (postal && !POSTAL_CODE_RE.test(postal)) {
    return t("libTexts.onboardingWizard.postalCode");
  }
  if (f.email.trim() && !CONTACT_EMAIL_RE.test(f.email.trim())) {
    return t("libTexts.onboardingWizard.contactEmail");
  }
  return null;
}

/**
 * The salon's contact email to save: the one written, or else the address of
 * whoever is setting the salon up (the field starts with it anyway). Never
 * blank while there is a fallback, so the web page and the aviso legal keep
 * a way to write to the salon.
 */
export function contactEmailToSave(written: string, signedInEmail: string | null | undefined): string {
  return written.trim() || (signedInEmail ?? "").trim();
}

/**
 * "Soy yo quien atiende": the professional takes the signed-in user's name.
 * Apellidos are optional, so a user with none gives "".
 */
export function selfProfessional(me: { firstName?: string | null; lastName?: string | null; email?: string | null } | null | undefined): {
  firstName: string;
  lastName: string;
  email: string;
} {
  return {
    firstName: (me?.firstName ?? "").trim(),
    lastName: (me?.lastName ?? "").trim(),
    email: (me?.email ?? "").trim(),
  };
}

/** The day after a YYYY-MM-DD date (calendar arithmetic, no time zone). */
export function nextDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}
