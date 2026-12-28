/** Who is coming to an appointment. Run: npx ts-node --project tsconfig.test.json --transpile-only lib/appointment-visitor.spec.ts */
import { visitorName } from "./appointment-visitor";

let fail = 0;
function check(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`  ${ok ? "✓" : "✗"} ${label}${ok ? "" : `: ${JSON.stringify(got)}`}`);
  if (!ok) fail++;
}

const client = { firstName: "Itziar", lastName: "Ramos" };
check("the client", visitorName({ client }), "Itziar Ramos");
check("somebody else, and whose record it is on", visitorName({ client, bookedForName: "Leire Ramos" }), "Leire Ramos (Itziar Ramos)");
check("a client given as text", visitorName({ client: "Itziar Ramos" }), "Itziar Ramos");
check("nobody", visitorName({ client: null }, "—"), "—");
if (fail) process.exit(1);
