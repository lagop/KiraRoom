/**
 * The margin after the trial (TRIAL_GRACE_DAYS): the red banner across the
 * dashboard, the header chip's "Margen: quedan N días", the console's
 * "Prueba terminada · margen" and the plan context's inGrace.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/trial-grace.spec.ts
 */
import * as fs from "fs";
import * as path from "path";
import { salonDayEs, salonDayTimeEs, trialGraceNotice, type TrialGraceInput } from "./trial-grace";
import { graceChipKey, trialChip, type TrialChipInput } from "./trial-countdown";
import { tenantStatusClass, tenantStatusKey } from "./saas-tenant";
import { planContextFromServer } from "./plan-context";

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

const at = (iso: string) => new Date(iso);
const HOUR = 60 * 60 * 1000;

// Trial ended 10 Dec 2026 at 10:30 Madrid (09:30Z): the margin runs to 13 Dec 10:30.
const trialEnd = "2026-12-10T09:30:00.000Z";
const inMargin = at("2026-12-11T12:00:00.000Z");

console.log("dates on the salon's calendar");
check("10 de diciembre", salonDayEs(at(trialEnd), "Europe/Madrid") === "10 de diciembre", salonDayEs(at(trialEnd), "Europe/Madrid"));
check(
  "13 de diciembre a las 10:30 (Madrid)",
  salonDayTimeEs(at("2026-12-13T09:30:00.000Z"), "Europe/Madrid") === "13 de diciembre a las 10:30",
  salonDayTimeEs(at("2026-12-13T09:30:00.000Z"), "Europe/Madrid"),
);
check(
  "Canaries: an hour earlier",
  salonDayTimeEs(at("2026-12-13T09:30:00.000Z"), "Atlantic/Canary") === "13 de diciembre a las 09:30",
);
check("a broken time zone: Madrid", salonDayEs(at(trialEnd), "Mars/Olympus") === "10 de diciembre");

console.log("the red banner");
const base: TrialGraceInput = {
  role: "owner",
  confirmed: true,
  subscriptionStatus: "trialing",
  trialEnd,
  subscribed: false,
  timezone: "Europe/Madrid",
  now: inMargin,
};
const owner = trialGraceNotice(base);
check(
  "owner: the exact text",
  owner?.text ===
    "Tu prueba terminó el 10 de diciembre. Elige un plan antes del 13 de diciembre a las 10:30 para seguir sin cortes: después tu cuenta pasará a modo lectura y tu página dejará de aceptar reservas.",
  owner,
);
check("owner: «Elegir plan»", owner?.cta === "Elegir plan");
const admin = trialGraceNotice({ ...base, role: "admin" });
check("admin: shown, no button", !!admin && admin.cta === null, admin);
check("admin: asked to tell the salon's management", !!admin?.text.includes("Pide a la dirección del salón que elija un plan."));
check("never «dueña»", !`${owner?.text} ${admin?.text}`.includes("dueña"));
check("staff: nothing", trialGraceNotice({ ...base, role: "staff" }) === null);
check("role not read yet: nothing", trialGraceNotice({ ...base, role: undefined }) === null);
check("before the server confirms: nothing", trialGraceNotice({ ...base, confirmed: false }) === null);
check("a plan already chosen: nothing", trialGraceNotice({ ...base, subscribed: true }) === null);
check("still in the trial: nothing", trialGraceNotice({ ...base, now: at("2026-12-10T09:00:00.000Z") }) === null);
check("from the moment the trial ends", trialGraceNotice({ ...base, now: at(trialEnd) }) !== null);
check("margin over: nothing (the read-only banner takes over)", trialGraceNotice({ ...base, now: at("2026-12-13T09:30:00.000Z") }) === null);
check("cancelled: nothing", trialGraceNotice({ ...base, subscriptionStatus: "cancelled" }) === null);

console.log("the header chip in the margin");
const chipBase: TrialChipInput = {
  role: "owner",
  confirmed: true,
  subscriptionStatus: "trialing",
  inTrial: true,
  trialEnd,
  subscribed: false,
  timezone: "Europe/Madrid",
  now: at("2026-12-10T10:30:00.000Z"),
};
const first = trialChip(chipBase);
check("an hour after: «Margen», 3 days, amber, a link", first?.kind === "grace" && first.days === 3 && first.tone === "amber" && first.link, first);
const second = trialChip({ ...chipBase, now: at("2026-12-11T10:30:00.000Z") });
check("next day: 2 days, amber", second?.days === 2 && second.tone === "amber", second);
const third = trialChip({ ...chipBase, now: at("2026-12-12T10:30:00.000Z") });
check("1 day left: red", third?.days === 1 && third.tone === "red", third);
const lastDay = trialChip({ ...chipBase, now: at("2026-12-13T08:00:00.000Z") });
check("the margin's last day: 0, red", lastDay?.days === 0 && lastDay.tone === "red", lastDay);
check("margin over: hidden", trialChip({ ...chipBase, now: at("2026-12-13T09:30:00.000Z") }) === null);
check("admin: no link", trialChip({ ...chipBase, role: "admin" })?.link === false);
check("staff: hidden", trialChip({ ...chipBase, role: "staff" }) === null);
check("a plan already chosen: hidden", trialChip({ ...chipBase, subscribed: true }) === null);
const inTrial = trialChip({ ...chipBase, now: at("2026-12-09T09:30:00.000Z") });
check("in the trial itself: still the trial's count", inTrial?.kind === "trial" && inTrial.days === 1, inTrial);
check("0 → «Margen: último día»", graceChipKey(0) === "trialChip.graceLastDay");
check("1 → «Margen: queda 1 día»", graceChipKey(1) === "trialChip.graceOneDay");
check("3 → «Margen: quedan N días»", graceChipKey(3) === "trialChip.graceDays");
for (const lang of ["es", "en"]) {
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, `../messages/${lang}.json`), "utf8"));
  const c = m.trialChip ?? {};
  check(
    `${lang}: margin chip texts`,
    ["graceDays", "graceOneDay", "graceLastDay", "graceTitle"].every((k) => typeof c[k] === "string") &&
      c.graceDays.includes("{days}"),
  );
  check(`${lang}: console status`, typeof m.saas?.console?.status_trialing_grace === "string");
  check(
    `${lang}: billing margin texts`,
    typeof m.billing?.graceUntil === "string" && typeof m.billing?.graceCheckoutNote === "string",
  );
}
const es = JSON.parse(fs.readFileSync(path.join(__dirname, "../messages/es.json"), "utf8"));
check("es: «Elige plan: quedan {days} días»", es.trialChip?.graceDays === "Elige plan: quedan {days} días");
check("es: «Prueba terminada · margen»", es.saas?.console?.status_trialing_grace === "Prueba terminada · margen");

console.log("the console");
check(
  "a trialing salon in its margin: «Prueba terminada · margen», amber",
  tenantStatusKey("trialing", trialEnd, inMargin) === "saas.console.status_trialing_grace" &&
    tenantStatusClass("trialing", trialEnd, inMargin).includes("amber"),
);
check("in the trial: «En prueba»", tenantStatusKey("trialing", trialEnd, at("2026-12-09T09:30:00.000Z")) === "saas.console.status_trialing");
check("without the trial's end: «En prueba»", tenantStatusKey("trialing") === "saas.console.status_trialing");
check("other statuses unchanged", tenantStatusKey("cancelled", trialEnd, inMargin) === "saas.console.status_cancelled");

console.log("the plan context");
const ctx = planContextFromServer({
  plan: "esencial",
  effectivePlan: "pro",
  status: "trialing",
  inTrial: true,
  inGrace: true,
  trialEnd,
  trialAccessUntil: "2026-12-13T09:30:00.000Z",
  readOnlyUntil: null,
  cancelledAt: null,
  cancelAt: null,
  subscribed: false,
  addOns: [],
  addOnFeatures: [],
});
check("inGrace and trialAccessUntil from the server, still Pro", ctx.inGrace && ctx.trialAccessUntil === "2026-12-13T09:30:00.000Z" && ctx.effectivePlan === "pro", ctx);
const older = planContextFromServer({
  plan: "esencial",
  effectivePlan: "pro",
  status: "trialing",
  inTrial: true,
  trialEnd: new Date(Date.now() - HOUR).toISOString(),
  readOnlyUntil: null,
  cancelledAt: null,
  cancelAt: null,
  subscribed: false,
  addOns: [],
  addOnFeatures: [],
});
check("an older server without inGrace: derived from trialEnd", older.inGrace === true && !!older.trialAccessUntil, older);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
