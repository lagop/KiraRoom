/**
 * Round 8 of the simulated salons: the terms dialog keeps the panel out of
 * reach, texts that contradicted themselves or came in the wrong language,
 * and the wording for salons that invoice with another system.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/round-8-fixes.spec.ts
 */
export {};

import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import { countKey } from "./home-dashboard";
import { INVALID_CREDENTIALS_MESSAGE, loginErrorText } from "./api-error-message";
import { translatorFor } from "./translate";

let pass = 0;
let fail = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  if (ok) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.log(`  ✗ ${label}`, detail ?? "");
  }
}
const source = (file: string) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const backend = (file: string) => JSON.parse(source(`../backend/src/translations/locales/${file}`));
const t = { es: translatorFor("es"), en: translatorFor("en") };

// The terms dialog: a native modal one, which makes the page behind it inert.
const modal = source("src/components/auth/terms-acceptance-modal.tsx");
check("the terms dialog opens as a modal of the browser", /<dialog\b/.test(modal) && /\.showModal\(\)/.test(modal));
check("Escape does not dismiss it", /onCancel=\{\(e\) => e\.preventDefault\(\)\}/.test(modal) && /onClose=\{open\}/.test(modal));

// A confirmation opened from a table cell does not take its nowrap.
check("a confirmation wraps its text wherever it opens", /whitespace-normal[^"]*text-left/.test(source("src/components/ui/ConfirmDialog.tsx")));

// The sign-in form's refusal, in its language.
check("the server's refusal is the one the form knows", backend("auth.es.json").error.invalidCredentials === INVALID_CREDENTIALS_MESSAGE);
check("in Spanish", loginErrorText(new Error(INVALID_CREDENTIALS_MESSAGE), t.es) === "Email o contraseña incorrectos.");
check("in English", loginErrorText(new Error(INVALID_CREDENTIALS_MESSAGE), t.en) === "Wrong email or password");
check("any other refusal says the server's reason", loginErrorText(new Error("Cuenta bloqueada"), t.en) === "Cuenta bloqueada");
check("not an error: the general one", loginErrorText("boom", t.en) === t.en("common.error"));

// "1 cita", "2 citas".
const visits = (n: number, l: "es" | "en") => t[l](countKey("analytics.appointments_count", n), { count: n });
check("one visit is singular", visits(1, "es") === "1 cita" && visits(1, "en") === "1 appointment", visits(1, "es"));
check("none or several, plural", visits(0, "es") === "0 citas" && visits(12, "en") === "12 appointments");

// Moving or creating at a past time: no "no se puede" next to "puedes".
const reasons = backend("appointment.es.json").reason;
for (const [reason, hint] of [
  [reasons.pastMove, es.appointments.calendarView.moveOutsideDescription],
  [reasons.pastCreate, es.appointments.drawer.outsideHoursDescription],
  [reasons.pastCreate, es.appointments.calendarView.outsideHours.hint],
]) {
  check(`"${reason} ${hint}"`, !/no se puede/i.test(reason) && /^Puedes/.test(hint));
}
check(
  "its title does not call a past time outside hours",
  ![es.appointments.calendarView.moveOutsideTitle, es.appointments.drawer.outsideHoursTitle, es.appointments.calendarView.outsideHours.title].some((x) => /fuera de horario/.test(x)),
);

// «Facturo con otro sistema»: nothing says that KiraRoom issues invoices.
for (const [lang, m] of [["es", es], ["en", en]] as const) {
  const fiscal = m.invoices.fiscalSettings.submissionUnavailableExternal;
  check(`${lang}: Ajustes fiscales offers no invoices here`, !/Puedes emitir|You can issue/.test(fiscal), fiscal);
  check(`${lang}: completing a visit announces no invoice`, !/factura|invoice/i.test(m.appointments.complete_notice_external));
}
check("Ajustes fiscales uses it", /draft\.externalInvoicing\s*\?\s*"invoices\.fiscalSettings\.submissionUnavailableExternal"/.test(source("app/dashboard/settings/fiscal/page.tsx")));

// The page for an address that does not exist.
check("the app has its own not-found page", /NotFoundScreen/.test(source("app/not-found.tsx")) && t.es("notFoundPage.title") === "Esta página no existe" && t.en("notFoundPage.title") !== "notFoundPage.title");

// JSX drops the line break before a tag: "durante4 años".
const glued: string[] = [];
for (const page of fs.readdirSync(path.join(__dirname, "../app/legal"), { withFileTypes: true })) {
  if (!page.isDirectory()) continue;
  const code = source(`app/legal/${page.name}/page.tsx`);
  for (const m of code.matchAll(/[\p{L},.:)]\r?\n\s*<(strong|a|em|Link)\b/gu)) glued.push(`${page.name}: ${code.slice(m.index! - 30, m.index! + 40)}`);
}
check("no legal text is stuck to the bold or the link after it", glued.length === 0, glued);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
