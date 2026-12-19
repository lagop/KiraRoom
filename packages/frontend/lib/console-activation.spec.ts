/**
 * Hand-rolled Node test runner, matching the style of the other frontend
 * specs. Run via:
 *
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/console-activation.spec.ts
 *
 * «Activación» in the console: how the funnel's figures are written, and
 * that the page, the menu entry and its texts are in place.
 */

import * as fs from "fs";
import * as path from "path";
import {
  ACTIVATION_STEPS,
  ActivationRecentSalon,
  formatSinceSignup,
  formatStepCount,
  recentTotals,
  weekLabel,
} from "./console-activation";

let pass = 0;
let fail = 0;
const failures: string[] = [];

function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    const msg = `  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`;
    console.log(msg);
    failures.push(msg);
  }
}

console.log("\n[formatSinceSignup]");
check("no salon reached it", formatSinceSignup(null), "—");
check("minutes under an hour", formatSinceSignup(0.25), "15 min");
check("zero is 0 min", formatSinceSignup(0), "0 min");
check("hours under two days", formatSinceSignup(5), "5 h");
check("hours with a decimal comma", formatSinceSignup(1.5), "1,5 h");
check("47.9 hours stay hours", formatSinceSignup(47.9), "47,9 h");
check("two days and more in days", formatSinceSignup(48), "2 días");
check("days with a decimal comma", formatSinceSignup(84), "3,5 días");
check("not a number", formatSinceSignup(Number.NaN), "—");

console.log("\n[formatStepCount]");
check("count and rounded share", formatStepCount({ count: 2, percent: 66.67 }), "2 · 67 %");
check("week without signups", formatStepCount({ count: 0, percent: null }), "0");

console.log("\n[weekLabel]");
check("Monday's day and month, no time-zone shift", weekLabel("2026-12-07").replace(/\./g, ""), "7 dic");

console.log("\n[recentTotals]");
const row = (steps: Partial<Record<(typeof ACTIVATION_STEPS)[number], string>>): ActivationRecentSalon => ({
  id: "x",
  name: "Salón",
  channel: "directo",
  createdAt: "2026-12-01T09:00:00.000Z",
  daysSinceSignup: 1,
  lastLoginAt: null,
  subscriptionStatus: "trialing",
  steps: { wizardDone: null, linkShared: null, firstAppointment: null, firstOnlineBooking: null, paid: null, ...steps },
});
check(
  "counts per step",
  recentTotals([row({ wizardDone: "2026-12-01T10:00:00.000Z" }), row({ wizardDone: "x", paid: "y" }), row({})]),
  { wizardDone: 2, linkShared: 0, firstAppointment: 0, firstOnlineBooking: 0, paid: 1 },
);

console.log("\n[page, menu and texts]");
const root = path.join(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
check("the page exists", fs.existsSync(path.join(root, "app/saas/activacion/page.tsx")), true);
check("the page reads GET /platform/activation", /getPlatformActivation\(\)/.test(read("app/saas/activacion/page.tsx")), true);
check("api calls /platform/activation", /this\.request\("\/platform\/activation"\)/.test(read("lib/api.ts")), true);
check("sidebar links to /saas/activacion", /href: "\/saas\/activacion"/.test(read("app/saas/components/sidebar.tsx")), true);
const es = JSON.parse(read("messages/es.json"));
const en = JSON.parse(read("messages/en.json"));
check("Spanish menu label", es.saas.nav.activation, "Activación");
check("same activation keys in es and en", Object.keys(es.saas.activation).sort(), Object.keys(en.saas.activation).sort());
for (const step of ACTIVATION_STEPS) check(`es names step ${step}`, typeof es.saas.activation[`step_${step}`], "string");
check("no «dueña» in the texts", /dueña/i.test(JSON.stringify(es.saas.activation)), false);

console.log("\n=== Summary ===");
console.log(`Pass: ${pass}, Fail: ${fail}`);
if (fail > 0) {
  console.log("\nFailures:");
  for (const f of failures) console.log(f);
  process.exit(1);
} else {
  console.log("✓ All console-activation tests passed.");
}
