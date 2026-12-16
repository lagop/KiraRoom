/**
 * What the platform console's Stripe page shows and sends. Pure, so it is
 * tested without the browser (platform-stripe.spec.ts).
 */
import type { PlatformStripeConfig, PlatformStripePreview, PlatformStripeUpdate, StripeMode } from "./api";

/** The seven events KiraRoom handles on its own account's webhook (charge.refunded only to note refunds in Cobros). */
export const STRIPE_WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "charge.refunded",
];

/** The events KiraRoom handles on the webhook for CONNECTED accounts (type "Cuentas conectadas" in Stripe). */
export const CONNECT_WEBHOOK_EVENTS = [
  "account.updated",
  "account.application.deauthorized",
  "checkout.session.completed",
  "checkout.session.expired",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.closed",
];

export function modeName(mode: StripeMode): string {
  return mode === "live" ? "real" : mode === "test" ? "de pruebas" : "sin Stripe";
}

/** One line on top of the page: can KiraRoom charge, and for real? */
export function stripeStatus(cfg: PlatformStripeConfig): { tone: "ok" | "test" | "off"; text: string } {
  // The same check as on saving, for what is in force (a key that cannot
  // be decrypted, or a .env changed under the console's values).
  if (cfg.problem) return { tone: "off", text: cfg.problem };
  if (cfg.mode === "none") {
    return { tone: "off", text: "KiraRoom no puede cobrar: falta la clave secreta de Stripe." };
  }
  if (cfg.webhookSecret.source === "none") {
    return { tone: "off", text: "Falta el secreto del webhook: Stripe cobraría, pero KiraRoom no se enteraría de los pagos." };
  }
  if (cfg.mode === "test") {
    return { tone: "test", text: "Modo de pruebas: los pagos son simulados (tarjeta 4242 4242 4242 4242). KiraRoom no cobra IVA." };
  }
  return { tone: "ok", text: "Modo real: los salones pagan de verdad. KiraRoom no cobra IVA." };
}

export interface StripeForm {
  secretKey: string;
  publishableKey: string;
  webhookSecret: string;
  otherWebhookSecret: string;
  otherSecretKey: string;
  otherPublishableKey: string;
  connectWebhookSecretTest: string;
  connectWebhookSecretLive: string;
}

/**
 * Props for every secret field on the page. Browsers fill a type="password"
 * field with a saved password (the console's own, say) whatever
 * autoComplete="off" says; that password was then sent as the secret key and
 * the save refused with a message about another field. "new-password" stops
 * the browser filling a saved one in; the data-* ones ask the password
 * managers (1Password, LastPass, Bitwarden, Dashlane) to leave it alone.
 */
export const SECRET_FIELD_PROPS = {
  type: "password",
  autoComplete: "new-password",
  spellCheck: false,
  "data-1p-ignore": "true",
  "data-lpignore": "true",
  "data-bwignore": "true",
  "data-form-type": "other",
} as const;

/** What each secret field must start with, and its name on the page. */
const SECRET_FIELDS: Array<{ field: keyof StripeForm; label: (other: string) => string; pattern: RegExp; expected: string }> = [
  { field: "secretKey", label: () => "Clave secreta", pattern: /^(sk|rk)_(test|live)_/, expected: "«sk_test_», «sk_live_» o «rk_…»" },
  { field: "webhookSecret", label: () => "Secreto del webhook", pattern: /^whsec_/, expected: "«whsec_»" },
  { field: "otherSecretKey", label: (o) => `Clave secreta de modo ${o}`, pattern: /^(sk|rk)_(test|live)_/, expected: "«sk_test_», «sk_live_» o «rk_…»" },
  { field: "otherWebhookSecret", label: (o) => `Secreto del webhook de modo ${o}`, pattern: /^whsec_/, expected: "«whsec_»" },
  { field: "connectWebhookSecretTest", label: () => "Secreto del webhook de cuentas conectadas · modo de pruebas", pattern: /^whsec_/, expected: "«whsec_»" },
  { field: "connectWebhookSecretLive", label: () => "Secreto del webhook de cuentas conectadas · modo real", pattern: /^whsec_/, expected: "«whsec_»" },
];

/**
 * The first typed secret that is not what its field takes, named, in
 * Spanish; null when all are fine. Checked before anything is sent, so the
 * message says which field to empty (often one the browser filled in).
 */
export function stripeFormProblem(form: StripeForm, otherModeName: string): string | null {
  for (const { field, label, pattern, expected } of SECRET_FIELDS) {
    const value = form[field].trim();
    if (value && !pattern.test(value)) {
      return `El campo «${label(otherModeName)}» tiene algo que no empieza por ${expected}. Puede que lo haya rellenado el navegador con una contraseña guardada: vacíalo si no querías cambiarlo.`;
    }
  }
  return null;
}

/** "Pasar a modo X": swaps the set in force with the saved one of the other mode. */
export const SWITCH_MODE: PlatformStripeUpdate = { switchMode: true };

/**
 * The request for "Guardar": typed secrets replace the stored ones (blank
 * keeps them; they are never shown back); the publishable key is sent only
 * when it changed. Null for nothing to save.
 */
export function stripeUpdate(form: StripeForm, cfg: PlatformStripeConfig): PlatformStripeUpdate | null {
  const out: PlatformStripeUpdate = {};
  if (form.secretKey.trim()) out.secretKey = form.secretKey.trim();
  if (form.webhookSecret.trim()) out.webhookSecret = form.webhookSecret.trim();
  if (form.otherWebhookSecret.trim()) out.otherWebhookSecret = form.otherWebhookSecret.trim();
  if (form.otherSecretKey.trim()) out.otherSecretKey = form.otherSecretKey.trim();
  if (form.connectWebhookSecretTest.trim()) out.connectWebhookSecretTest = form.connectWebhookSecretTest.trim();
  if (form.connectWebhookSecretLive.trim()) out.connectWebhookSecretLive = form.connectWebhookSecretLive.trim();
  const pk = form.publishableKey.trim();
  if (pk && pk !== (cfg.publishableKey.value ?? "")) out.publishableKey = pk;
  const otherPk = form.otherPublishableKey.trim();
  if (otherPk && otherPk !== (cfg.other.publishableKey.value ?? "")) out.otherPublishableKey = otherPk;
  return Object.keys(out).length > 0 ? out : null;
}

/** "Volver a lo del servidor (.env)": the three console fields cleared at once. */
export const BACK_TO_SERVER: PlatformStripeUpdate = { secretKey: null, publishableKey: null, webhookSecret: null };

/** The three the other mode needs before "Pasar a modo X" can work, with what is saved of each. */
export function otherModeChecklist(cfg: PlatformStripeConfig): Array<{ label: string; saved: boolean }> {
  return [
    { label: "Clave secreta", saved: !!cfg.other.secretKey.lastFour },
    { label: "Clave publicable", saved: !!cfg.other.publishableKey.value },
    { label: "Secreto del webhook", saved: cfg.other.webhookSecret.source === "console" },
  ];
}

/** Whether anything of the three is set in the console (else the button has nothing to do). */
export function hasConsoleKeys(cfg: PlatformStripeConfig): boolean {
  return [cfg.secretKey.source, cfg.publishableKey.source, cfg.webhookSecret.source].some(
    (s) => s === "console" || s === "unreadable",
  );
}

/**
 * The confirmation before saving: which mode will result, and on a mode
 * change the salons with the other mode's data. Null when no confirmation
 * is needed (the mode does not change).
 */
export function previewWarning(p: PlatformStripePreview): { title: string; lines: string[]; destructive: boolean } | null {
  if (p.modeAfter === p.modeBefore) return null;
  const lines: string[] = [];
  if (p.modeAfter === "live") {
    lines.push("Pasarás a modo REAL: los salones pagarán de verdad con sus tarjetas.");
  } else if (p.modeAfter === "test") {
    lines.push("Pasarás a modo DE PRUEBAS: los pagos serán simulados y nadie pagará de verdad, aunque los planes se activen.");
  } else {
    lines.push("KiraRoom dejará de poder cobrar: no quedará ninguna clave secreta de Stripe.");
  }
  if (p.impact) {
    const other = modeName(p.modeAfter === "live" ? "test" : "live");
    lines.push(
      p.impact.otherModeSalons === 0
        ? `Ningún salón tiene cliente ni suscripción de Stripe en modo ${other}.`
        : `${p.impact.otherModeSalons} salón(es) tienen cliente o suscripción de Stripe en modo ${other}: al pagar se les creará uno nuevo, y su suscripción anterior ya no se podrá gestionar desde KiraRoom.`,
    );
    if (p.impact.activePlansTotal > 0) {
      const names = p.impact.activePlans.map((t) => `${t.name}${t.plan ? ` (${t.plan})` : ""}`).join(", ");
      const more = p.impact.activePlansTotal > p.impact.activePlans.length ? "…" : "";
      lines.push(
        `${p.impact.activePlansTotal} plan(es) activo(s) se pagaron en modo ${other} y seguirán activos hasta que los revises: ${names}${more}.`,
      );
    }
  }
  return {
    title: `¿Pasar Stripe a modo ${modeName(p.modeAfter)}?`,
    lines,
    destructive: p.modeAfter !== "test",
  };
}
