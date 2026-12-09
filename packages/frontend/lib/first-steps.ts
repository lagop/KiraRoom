/**
 * The home's «Primeros pasos» card: three big steps for a salon that has
 * just signed up, ticked from the onboarding state the checklist already
 * reads (GET /onboarding/state) plus GET /onboarding/home.
 *
 * 1. «Comparte tu enlace de reservas»: the checklist's widget_qr_setup (the
 *    link or QR taken from Compartir or from this card, a widget, or an
 *    online booking already in).
 * 2. «Haz una reserva de prueba»: the test booking was made (its event stays
 *    after the booking is deleted the next day), or the salon already has a
 *    real appointment, which shows the same thing in its agenda.
 * 3. «Importa tus clientas»: the checklist's clients_import (the salon has
 *    clients of its own, imported or not).
 * A step the salon skipped in the checklist counts as settled.
 *
 * Who and when: owner and admins only, not in read-only, not once hidden
 * with its button (per salon, in this browser), and only while the salon is
 * new. «New» is: fewer than 14 days since signup OR no real (non-test)
 * appointment yet. The OR keeps it for the first two weeks even after an
 * early first booking (the link and the clients still matter then), and
 * past two weeks for a salon that still has no appointment at all, which is
 * the one that needs it most. A salon with history never sees it.
 *
 * When the three are done the card says «¡Todo listo!» once (remembered in
 * this browser) and is gone the next time.
 *
 * No React and no Next imports, so lib/first-steps.spec.ts can run it.
 */

export const FIRST_STEPS_NEW_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export type FirstStepKey = "share_link" | "test_booking" | "import_clients";
export const FIRST_STEP_KEYS: readonly FirstStepKey[] = ["share_link", "test_booking", "import_clients"];

/** The part of GET /onboarding/state read here. */
export interface FirstStepsState {
  steps: Record<string, { status: string } | undefined>;
  detectResults: Record<string, boolean>;
}

/** GET /onboarding/home. */
export interface FirstStepsHome {
  signedUpAt: string | null;
  testBookingMade: boolean;
}

/** Done in the checklist: detected now, or stored done. */
function checklistDone(state: FirstStepsState, key: string): boolean {
  return state.detectResults?.[key] === true || state.steps?.[key]?.status === "done";
}

/** Done, or skipped by the salon in the checklist. */
function checklistSettled(state: FirstStepsState, key: string): boolean {
  return checklistDone(state, key) || state.steps?.[key]?.status === "skipped";
}

/** The salon has a real (non-test) appointment: the checklist's first_booking. */
export function hasRealAppointment(state: FirstStepsState): boolean {
  return checklistDone(state, "first_booking");
}

export function firstStepsProgress(state: FirstStepsState, home: FirstStepsHome): Record<FirstStepKey, boolean> {
  return {
    share_link: checklistSettled(state, "widget_qr_setup"),
    test_booking: home.testBookingMade || hasRealAppointment(state),
    import_clients: checklistSettled(state, "clients_import"),
  };
}

/** Fewer than 14 days since signup, or no real appointment yet. */
export function isNewSalon(state: FirstStepsState, home: FirstStepsHome, now: Date): boolean {
  if (!hasRealAppointment(state)) return true;
  if (!home.signedUpAt) return false;
  const since = now.getTime() - new Date(home.signedUpAt).getTime();
  return Number.isFinite(since) && since < FIRST_STEPS_NEW_DAYS * DAY_MS;
}

export interface FirstStepsInput {
  role: string | null | undefined;
  /** The salon is read-only (trial over without a plan, cancelled, suspended). */
  readOnly: boolean;
  state: FirstStepsState | null | undefined;
  home: FirstStepsHome | null | undefined;
  /** Hidden with its button, in this browser. */
  dismissed: boolean;
  /** «¡Todo listo!» was already shown, in this browser. */
  allDoneSeen: boolean;
  now: Date;
}

export type FirstStepsView = "hidden" | "steps" | "all_done";

export function firstStepsView(input: FirstStepsInput): FirstStepsView {
  if (input.role !== "owner" && input.role !== "admin") return "hidden";
  if (input.readOnly || input.dismissed) return "hidden";
  if (!input.state || !input.home) return "hidden";
  if (!isNewSalon(input.state, input.home, input.now)) return "hidden";
  const progress = firstStepsProgress(input.state, input.home);
  if (FIRST_STEP_KEYS.every((k) => progress[k])) return input.allDoneSeen ? "hidden" : "all_done";
  return "steps";
}

/** localStorage keys, per salon: one browser can sign in to several. */
export function firstStepsDismissKey(tenantId: string | null | undefined): string {
  return `kr.firstSteps.dismissed.${tenantId ?? "unknown"}`;
}
export function firstStepsAllDoneKey(tenantId: string | null | undefined): string {
  return `kr.firstSteps.allDoneSeen.${tenantId ?? "unknown"}`;
}
