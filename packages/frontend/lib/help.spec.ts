/**
 * Hand-rolled Node test runner, matching the style of the other frontend
 * specs. Run via:
 *
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/help.spec.ts
 */

import { audienceLabel, helpSections, plansLabel, supportHistory } from "./help";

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

console.log("\n=== plans and audience ===");
check("every plan: no label", plansLabel(null), null);
check("all three: no label", plansLabel(["esencial", "pro", "empresa"]), null);
check("one plan", plansLabel(["empresa"]), "Plan Empresa");
check("two plans", plansLabel(["pro", "empresa"]), "Planes Pro y Empresa");
check("owner only", audienceLabel("owner"), "Solo quien dirige el salón");
check("everyone: no label", audienceLabel(null), null);

console.log("\n=== article sections ===");
check(
  "intro, then one section per ## heading",
  helpSections("Intro.\n\n## Paso a paso\n1. Uno\n2. Dos\n\n## Si no sale\nTexto."),
  [
    { heading: null, text: "Intro." },
    { heading: "Paso a paso", text: "1. Uno\n2. Dos" },
    { heading: "Si no sale", text: "Texto." },
  ],
);
check("no headings: one section", helpSections("Solo texto."), [{ heading: null, text: "Solo texto." }]);

console.log("\n=== what the assistant reads back ===");
const many = Array.from({ length: 20 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: `m${i}` }));
check("the last 12", supportHistory(many).map((m) => m.content)[0], "m8");
check("cut to 2000 characters", supportHistory([{ role: "user", content: "x".repeat(3000) }])[0].content.length, 2000);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) {
  console.log(failures.join("\n"));
  process.exit(1);
}
