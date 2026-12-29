/**
 * Round 5 (a salon's opening week): the plan during a trial, what a cheaper
 * plan loses, addresses nobody typed, and a name for every action the
 * console's Actividad lists.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/week-opening-fixes.spec.ts
 */
export {};

import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import { auditActionKey } from "./audit-log-view";
import { shownEmail } from "./placeholder-email";
import { planContextFromServer } from "./plan-context";
import { featuresLost } from "../src/lib/plans";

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

const inTrial = (plan: string) =>
  planContextFromServer({ plan, subscriptionStatus: "trialing", inTrial: true } as any).effectivePlan;
check("a trial has Pro", inTrial("esencial") === "pro", inTrial("esencial"));
check("a trial with Empresa contracted has Empresa", inTrial("empresa") === "empresa", inTrial("empresa"));

check("Empresa to Pro loses multi-local", featuresLost("empresa", "pro").some((k) => /location/i.test(k)), featuresLost("empresa", "pro"));
check("Pro to Empresa loses nothing", featuresLost("pro", "empresa").length === 0, featuresLost("pro", "empresa"));

check("a stand-in address is not shown", shownEmail("pro-1@placeholder.local") === "" && shownEmail(null) === "");
check("a real one is", shownEmail(" ana@salon.es ") === "ana@salon.es");

// Every action the backend records, read from its code.
const actions = new Set<string>();
const walk = (dir: string) => {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p);
    else if (p.endsWith(".ts") && !p.endsWith(".spec.ts")) {
      const src = fs.readFileSync(p, "utf8");
      if (!/audit/i.test(src)) continue;
      for (const m of src.matchAll(/audit\w*(?:\??\.|\s*)(?:record\w*|log|write)?\s*\(\s*(?:tx,\s*|user,\s*)?["']([a-zA-Z_]+(?:\.[a-zA-Z_]+)*)["']/gi)) actions.add(m[1]);
      for (const m of src.matchAll(/\baction:\s*["']([a-z_]+(?:\.[a-zA-Z_]+)+)["']/g)) actions.add(m[1]);
    }
  }
};
walk(path.join(__dirname, "../../backend/src"));
const label = (messages: any, action: string) =>
  auditActionKey(action).split(".").reduce((node: any, k) => node?.[k], messages);
check("the actions were found", actions.size > 30, actions.size);
const without = [...actions].filter((a) => typeof label(es, a) !== "string" || typeof label(en, a) !== "string");
check("every recorded action has a name in Actividad", without.length === 0, without);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
