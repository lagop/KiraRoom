/**
 * The platform console's Stripe page: the status line, what "Guardar" and
 * "Volver a lo del servidor" send, and the warning before a mode change.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/platform-stripe.spec.ts
 */
import type { PlatformStripeConfig } from "./api";
import {
  BACK_TO_SERVER,
  STRIPE_WEBHOOK_EVENTS,
  SWITCH_MODE,
  hasConsoleKeys,
  otherModeChecklist,
  previewWarning,
  SECRET_FIELD_PROPS,
  stripeFormProblem,
  stripeStatus,
  stripeUpdate,
} from "./platform-stripe";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}`, detail ?? "");
  }
}

const off: PlatformStripeConfig = {
  mode: "none",
  secretKey: { source: "none", lastFour: null },
  publishableKey: { source: "none", value: null },
  webhookSecret: { source: "none", lastFour: null },
  otherWebhookSecret: { source: "none", lastFour: null, mode: "none" },
  connectWebhook: { test: { lastFour: null }, live: { lastFour: null } },
  other: {
    mode: "none",
    secretKey: { lastFour: null },
    publishableKey: { value: null },
    webhookSecret: { source: "none", lastFour: null },
    canSwitch: false,
    switchProblem: "Falta guardar la clave secreta, la clave publicable, el secreto del webhook del otro modo.",
  },
  server: { mode: "none", hasWebhookSecret: false },
  problem: null,
  taxIgnored: false,
  updatedAt: null,
  updatedBy: null,
};
const testMode: PlatformStripeConfig = {
  ...off,
  mode: "test",
  secretKey: { source: "console", lastFour: "6789" },
  publishableKey: { source: "console", value: ["pk", "test", "abc"].join("_") },
  webhookSecret: { source: "console", lastFour: "wxyz" },
};

check("no key: cannot charge", stripeStatus(off).tone === "off");
check(
  "a key without the webhook secret is flagged",
  stripeStatus({ ...testMode, webhookSecret: { source: "none", lastFour: null } }).tone === "off",
);
check("test mode says so, with the test card", stripeStatus(testMode).tone === "test" && /4242/.test(stripeStatus(testMode).text));
check("live mode", /Modo real/.test(stripeStatus({ ...testMode, mode: "live" }).text));
check(
  "a problem in force (e.g. a key that cannot be decrypted) is shown in red",
  stripeStatus({ ...testMode, problem: "No se puede descifrar" }).tone === "off",
);

const form = {
  secretKey: "",
  publishableKey: testMode.publishableKey.value!,
  webhookSecret: "",
  otherWebhookSecret: "",
  otherSecretKey: "",
  otherPublishableKey: "",
  connectWebhookSecretTest: "",
  connectWebhookSecretLive: "",
};
check("nothing changed: nothing to save", stripeUpdate(form, testMode) === null);
const typed = ["sk", "live", "fictitious0123"].join("_");
check("a typed secret key is sent", stripeUpdate({ ...form, secretKey: ` ${typed} ` }, testMode)?.secretKey === typed);
check("no tax switch is ever sent", !("taxEnabled" in (stripeUpdate({ ...form, secretKey: typed }, testMode) ?? {})));
check(
  "«Volver a lo del servidor» clears the three at once",
  JSON.stringify(BACK_TO_SERVER) === JSON.stringify({ secretKey: null, publishableKey: null, webhookSecret: null }),
);
check("…offered only with something in the console", hasConsoleKeys(testMode) && !hasConsoleKeys(off));

const typedLivePk = ["pk", "live", "fictitious0123"].join("_");
const savedOther = stripeUpdate({ ...form, otherSecretKey: ` ${typed} `, otherPublishableKey: typedLivePk, otherWebhookSecret: "whsec_x" }, testMode);
check(
  "the other mode's keys are sent as typed, apart from the ones in force",
  savedOther?.otherSecretKey === typed && savedOther?.otherPublishableKey === typedLivePk && !("secretKey" in savedOther),
);
check(
  "a saved publishable key that was not touched is not sent again",
  stripeUpdate(
    { ...form, otherPublishableKey: typedLivePk },
    { ...testMode, other: { ...testMode.other, publishableKey: { value: typedLivePk } } },
  ) === null,
);
const typedWh = ["whsec", "fictitious0123"].join("_");
check(
  "the connected-accounts webhook secrets are sent as typed, apart from the rest",
  (() => {
    const u = stripeUpdate({ ...form, connectWebhookSecretTest: ` ${typedWh} `, connectWebhookSecretLive: typedWh }, testMode);
    return u?.connectWebhookSecretTest === typedWh && u?.connectWebhookSecretLive === typedWh && !("webhookSecret" in u);
  })(),
);
check("«Pasar a modo X» sends only the switch", JSON.stringify(SWITCH_MODE) === JSON.stringify({ switchMode: true }));
const checklist = otherModeChecklist({
  ...testMode,
  other: {
    ...testMode.other,
    secretKey: { lastFour: "6789" },
    publishableKey: { value: typedLivePk },
    webhookSecret: { source: "server", lastFour: "abcd" },
  },
});
check(
  "the checklist shows what is still missing for the other mode (a webhook secret only in the .env does not count)",
  JSON.stringify(checklist.map((c) => c.saved)) === JSON.stringify([true, true, false]),
);

const toLive = previewWarning({
  modeBefore: "test",
  modeAfter: "live",
  problem: null,
  impact: {
    otherModeSalons: 2,
    activePlansTotal: 1,
    activePlans: [{ id: "t1", name: "Salón Lucía", slug: "lucia", plan: "pro", subscriptionStatus: "active" }],
  },
});
check("going live says it plainly", !!toLive && /modo REAL/.test(toLive.lines[0]) && toLive.destructive);
check("…with the salons of the other mode", !!toLive && /2 salón/.test(toLive.lines[1]) && /Salón Lucía \(pro\)/.test(toLive.lines[2]));
check("same mode: no warning", previewWarning({ modeBefore: "test", modeAfter: "test", problem: null, impact: null }) === null);
check("the seven webhook events", STRIPE_WEBHOOK_EVENTS.length === 7 && STRIPE_WEBHOOK_EVENTS.includes("invoice.payment_failed") && STRIPE_WEBHOOK_EVENTS.includes("charge.refunded"));

// Browser autofill (audit 2026-12-16): a saved password landed in «Clave secreta».
const emptyForm = {
  secretKey: "", publishableKey: "", webhookSecret: "", otherWebhookSecret: "",
  otherSecretKey: "", otherPublishableKey: "", connectWebhookSecretTest: "", connectWebhookSecretLive: "",
};
check("an empty form has no problem", stripeFormProblem(emptyForm, "real") === null);
check("only the Connect secret typed: fine", stripeFormProblem({ ...emptyForm, connectWebhookSecretLive: "whsec_abc" }, "real") === null);
const filled = stripeFormProblem({ ...emptyForm, secretKey: "MiContraseña1", connectWebhookSecretLive: "whsec_abc" }, "real");
check("a password filled into «Clave secreta» is named, with what to do", !!filled && filled.includes("«Clave secreta»") && filled.includes("navegador") && filled.includes("vacíalo"), filled);
const otherFilled = stripeFormProblem({ ...emptyForm, otherSecretKey: "hunter2" }, "real");
check("…and the other mode's field by its own name", !!otherFilled && otherFilled.includes("«Clave secreta de modo real»"), otherFilled);
const wrongWebhook = stripeFormProblem({ ...emptyForm, connectWebhookSecretLive: "sk_live_x" }, "real");
check("a key pasted into a webhook field says it wants whsec_", !!wrongWebhook && wrongWebhook.includes("cuentas conectadas · modo real") && wrongWebhook.includes("whsec_"), wrongWebhook);
check("real keys pass, restricted too", stripeFormProblem({ ...emptyForm, secretKey: " sk_live_123 ", otherSecretKey: "rk_test_9", webhookSecret: "whsec_1", otherWebhookSecret: "whsec_2", connectWebhookSecretTest: "whsec_3" }, "real") === null);
check("secret fields ask the browser not to fill a saved password", SECRET_FIELD_PROPS.type === "password" && SECRET_FIELD_PROPS.autoComplete === "new-password" && SECRET_FIELD_PROPS["data-1p-ignore"] === "true");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
