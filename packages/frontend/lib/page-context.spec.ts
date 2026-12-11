/**
 * Hand-rolled Node test runner, matching the style of the other frontend
 * specs. Run via:
 *
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/page-context.spec.ts
 */

import * as fs from "fs";
import * as path from "path";
import { PAGE_CONTEXT_SCREEN, PageContextSchema } from "@kira/shared";
import { DASHBOARD_NAV } from "./dashboard-nav";
import { PANEL_SCREENS, pageContextFor, screenName } from "./page-context";
import { HELP_PANEL_TAB_KEY, helpSlugFromHref, savedHelpTab } from "./help-panel";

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

const UUID = "0b7e2a52-5c1e-4c8e-9a51-0d8d3f0e1a2b";
const CUID = "ckz1x2y3z4a5b6c7d8e9f0g1h";

console.log("\n=== a name for every screen ===");
const menu = DASHBOARD_NAV.flatMap((e) => (e.kind === "link" ? [e] : e.items)).map((l) => l.href);
check("every menu link has a screen name", menu.filter((href) => !screenName(href)), []);
check(
  "every name passes the server's check",
  PANEL_SCREENS.filter(([, name]) => !PAGE_CONTEXT_SCREEN.test(name)).map(([, n]) => n),
  [],
);
// Every route listed is a page of the panel ("[id]" = any dynamic folder).
const APP = path.resolve(__dirname, "../app");
function pageExists(route: string): boolean {
  const walk = (dir: string, rest: string[]): boolean => {
    if (rest.length === 0) return fs.existsSync(path.join(dir, "page.tsx"));
    const [head, ...tail] = rest;
    if (head === "[id]") {
      const dyn = fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => /^\[[^.\]]+\]$/.test(d)) : [];
      return dyn.some((d) => walk(path.join(dir, d), tail));
    }
    return walk(path.join(dir, head), tail);
  };
  return walk(APP, route.split("/").filter(Boolean));
}
check("every listed route is a page", PANEL_SCREENS.filter(([r]) => !pageExists(r)).map(([r]) => r), []);
check("home", screenName("/dashboard"), "Inicio");
check("till", screenName("/dashboard/pos"), "Caja");
check("a literal route beats [id]", screenName("/dashboard/clients/import"), "Importar datos");
check("a client's file", screenName(`/dashboard/clients/${UUID}`), "Ficha de clienta");
check("trailing slash", screenName("/dashboard/services/"), "Servicios");
check("unknown screen", screenName("/dashboard/nope/deeper"), null);

console.log("\n=== what is sent ===");
check("home", pageContextFor("/dashboard"), { path: "/dashboard", screen: "Inicio" });
check("client file with a uuid", pageContextFor(`/dashboard/clients/${UUID}`), {
  path: `/dashboard/clients/${UUID}`,
  screen: "Ficha de clienta",
  clientId: UUID,
});
check("appointment with a cuid", pageContextFor(`/dashboard/appointments/${CUID}`), {
  path: `/dashboard/appointments/${CUID}`,
  screen: "Ficha de cita",
  appointmentId: CUID,
});
check("professional edit page", pageContextFor(`/dashboard/professionals/${UUID}/edit`), {
  path: `/dashboard/professionals/${UUID}/edit`,
  screen: "Editar profesional",
  professionalId: UUID,
});
check("no id for a non-id segment", pageContextFor("/dashboard/clients/import"), {
  path: "/dashboard/clients/import",
  screen: "Importar datos",
});
check("an id that does not look like one is left out", pageContextFor("/dashboard/clients/12345"), {
  path: "/dashboard/clients/12345",
  screen: "Ficha de clienta",
});
check("query and fragment dropped", pageContextFor("/dashboard/pos?x=1#y"), { path: "/dashboard/pos", screen: "Caja" });
check("outside the panel: nothing", pageContextFor("/saas/tenants"), null);
check("odd characters: nothing", pageContextFor("/dashboard/a b"), null);
check(
  "every menu link gives a context the server accepts",
  menu.filter((href) => !PageContextSchema.safeParse(pageContextFor(href)).success),
  [],
);

console.log("\n=== the panel's tab and article links ===");
check("tab key", HELP_PANEL_TAB_KEY, "kira-help-panel-tab");
check("saved copilot", savedHelpTab("copiloto"), "copiloto");
check("saved ayuda", savedHelpTab("ayuda"), "ayuda");
check("nothing saved: Ayuda", savedHelpTab(null), "ayuda");
check("junk saved: Ayuda", savedHelpTab("<x>"), "ayuda");
check("article link", helpSlugFromHref("/dashboard/ayuda/cobrar-en-caja"), "cobrar-en-caja");
check("article link with fragment", helpSlugFromHref("/dashboard/ayuda/cobrar-en-caja#x"), "cobrar-en-caja");
check("the Ayuda page is not an article", helpSlugFromHref("/dashboard/ayuda"), null);
check("another screen", helpSlugFromHref("/dashboard/pos"), null);
check("odd slug", helpSlugFromHref("/dashboard/ayuda/Bad_Slug"), null);
check("other site", helpSlugFromHref("https://evil.example/dashboard/ayuda/cobrar-en-caja"), null);
check("nothing", helpSlugFromHref(undefined), null);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) {
  console.log(failures.join("\n"));
  process.exit(1);
}
