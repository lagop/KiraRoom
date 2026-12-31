/** Who is coming to an appointment. Run: npx ts-node --project tsconfig.test.json --transpile-only lib/appointment-visitor.spec.ts */
import { visitorName, visitProfessionalNames, visitServiceNames } from "./appointment-visitor";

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

const ines = { firstName: "Inés", lastName: "Vega" };
const pau = { firstName: "Pau", lastName: "Ruiz" };
const visit = {
  service: { name: "Corte" },
  professional: ines,
  services: [
    { status: "scheduled", service: { name: "Corte" }, professional: null },
    { status: "cancelled", service: { name: "Tinte" }, professional: pau },
    { status: "scheduled", service: { name: "Peinado" }, professional: pau },
  ],
};
check("every service of a visit, without the ones taken off it", visitServiceNames(visit), "Corte + Peinado");
check("and everyone who does it", visitProfessionalNames(visit), "Inés Vega, Pau Ruiz");
check("a visit of one service", visitServiceNames({ service: { name: "Corte" }, services: [] }), "Corte");
check("one person, once", visitProfessionalNames({ professional: ines, services: [{ professional: ines }, {}] }), "Inés Vega");
check("no service left in the catalogue", visitServiceNames({ service: null }, "Cita"), "Cita");
if (fail) process.exit(1);
