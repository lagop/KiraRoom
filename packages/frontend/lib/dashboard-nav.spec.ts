/**
 * The panel menu: who sees what, and which group opens for the current page.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/dashboard-nav.spec.ts
 */

import * as fs from "fs";
import * as path from "path";
import { DASHBOARD_NAV, NavEntry, NavLink, activeGroup, badgesIn, isActive, isOwner, managersOnlyPage, navFor, pageTitleKey } from "./dashboard-nav";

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

const links = (nav: NavEntry[]): NavLink[] => nav.flatMap((e) => (e.kind === "link" ? [e] : e.items));
const ids = (nav: NavEntry[]) => links(nav).map((l) => l.id);

console.log("who sees what");
{
  const owner = ids(navFor("owner"));
  const staff = ids(navFor("staff"));
  const staffOnly = links(DASHBOARD_NAV).filter((l) => l.staffOnly).map((l) => l.id);
  check("the staff-only screens are their security, their own time off and their own commissions", staffOnly.join() === "my-time-off,my-commissions,security-staff", staffOnly);
  check("staff see Mis comisiones, the owner the salon's Comisiones", staff.includes("my-commissions") && !staff.includes("commissions") && owner.includes("commissions") && !owner.includes("my-commissions"));
  check("the owner sees every screen but the staff-only ones", owner.length === links(DASHBOARD_NAV).length - staffOnly.length, owner);
  check("staff ask for their time off; the owner answers the requests", staff.includes("my-time-off") && !staff.includes("time-off-requests") && owner.includes("time-off-requests") && !owner.includes("my-time-off"));
  check(
    "only the owner and managers fetch the pending requests and conversations badges",
    badgesIn(navFor("owner")).sort().join() === "receptionist-attention,time-off-requests" &&
      badgesIn(navFor("admin")).sort().join() === "receptionist-attention,time-off-requests" &&
      badgesIn(navFor("staff")).length === 0,
  );
  check("Conversaciones is for the owner and admins (the API agrees)", owner.includes("conversations") && ids(navFor("admin")).includes("conversations") && !staff.includes("conversations"));
  check("the owner finds the plan and subscription in the menu", owner.includes("billing"));
  check("admins do not see Facturación (billing is the owner's, B7)", !ids(navFor("admin")).includes("billing"));
  check("admins still see the invoices", ids(navFor("admin")).includes("invoices"));
  check("before the user is read nobody counts as the owner", !isOwner(null) && !isOwner("admin") && isOwner("owner"));
  check("the website widget is in Ajustes, for managers only", owner.includes("widget") && !staff.includes("widget") && activeGroup(navFor("owner"), "/dashboard/settings/widget") === "settings");
  check("the calendar feeds are in Ajustes, for managers only", owner.includes("calendar-feeds") && ids(navFor("admin")).includes("calendar-feeds") && !staff.includes("calendar-feeds") && activeGroup(navFor("owner"), "/dashboard/settings/calendar-feeds") === "settings");
  check("staff keep their daily screens", ["dashboard", "appointments", "clients", "wait-list", "pos", "share"].every((id) => staff.includes(id)), staff);
  check("staff do not see the salon's management screens", !["payments", "professionals", "billing", "analytics", "whatsapp", "invoices"].some((id) => staff.includes(id)), staff);
  check("staff keep their own two-step verification", staff.includes("security-staff"));
  check("no menu item opens the hidden salon Stripe keys page", !links(DASHBOARD_NAV).some((l) => l.href.startsWith("/dashboard/settings/stripe")));
  check("staff have no settings group and no empty team group", !navFor("staff").some((e) => e.id === "settings" || e.id === "team"));
  check("before the user is read, the menu is the staff one (matches the server render)", ids(navFor(null)).join() === staff.join());
}

console.log("current page");
{
  const billing = links(DASHBOARD_NAV).find((l) => l.id === "billing")!;
  const general = links(DASHBOARD_NAV).find((l) => l.id === "settings")!;
  const invoices = links(DASHBOARD_NAV).find((l) => l.id === "invoices")!;
  check("the billing page is not active on the invoices page", !isActive(billing, "/dashboard/billing/invoices"));
  check("invoices are active on a new invoice", isActive(invoices, "/dashboard/billing/invoices/new"));
  check("«Generales» only on the settings index", isActive(general, "/dashboard/settings") && !isActive(general, "/dashboard/settings/salon"));
  check("a prefix of another path is not a match", !isActive(invoices, "/dashboard/billing/invoices-old"));

  const nav = navFor("owner");
  check("the billing page opens Ajustes", activeGroup(nav, "/dashboard/billing") === "settings");
  check("a WhatsApp campaign opens Marketing", activeGroup(nav, "/dashboard/marketing/whatsapp/new") === "marketing");
  check("the till opens Caja y ventas", activeGroup(nav, "/dashboard/pos") === "sales");
  check("the till's products open Caja y ventas, for managers only", activeGroup(nav, "/dashboard/pos/products") === "sales" && !ids(navFor("staff")).includes("pos-products") && ids(navFor("owner")).includes("pos-products"));
  check("a top-level page opens no group", activeGroup(nav, "/dashboard/appointments") === null);
  check("the requests page opens Equipo y servicios", activeGroup(nav, "/dashboard/solicitudes-ausencia") === "team");
}

console.log("plan badges");
{
  const pro = links(DASHBOARD_NAV).filter((l) => l.pro).map((l) => l.id);
  // Not in Esencial (PLAN_MATRIX, backend subscriptions.service.ts): the menu says so.
  check("Promociones and Fidelización show the Pro badge", pro.includes("promotions") && pro.includes("loyalty"), pro);
  check("gift cards keep theirs", pro.includes("gift-cards"), pro);
  check("Campañas de email shows it (backend gates email_marketing)", pro.includes("email-campaigns"), pro);
  check("Comisiones shows it too (Pro and up)", pro.includes("commissions"), pro);
  // C4: in every plan, the backend gates none of them.
  check("Fiscal, Contabilidad and Rebooking carry no Pro badge", !["fiscal", "accounting", "rebooking"].some((id) => pro.includes(id)), pro);
  const empresa = links(DASHBOARD_NAV).filter((l) => l.empresa).map((l) => l.id);
  check("Multi-local is in Ajustes with the Empresa badge", empresa.join() === "multi-location", empresa);
  check(
    "Multi-local opens Ajustes, for managers only",
    activeGroup(DASHBOARD_NAV, "/dashboard/multi-location") === "settings" && !ids(navFor("staff")).includes("multi-location"),
  );
}

console.log("management pages a professional opens by their address");
{
  // The pages found open to staff by URL, all of them, and the rest of the
  // management screens.
  const managementPages = [
    "/dashboard/professionals",
    "/dashboard/professionals/new",
    "/dashboard/professionals/pro-1/edit",
    "/dashboard/services",
    "/dashboard/services/new",
    "/dashboard/commissions",
    "/dashboard/pos/products",
    "/dashboard/gift-cards",
    "/dashboard/reviews",
    "/dashboard/solicitudes-ausencia",
    "/dashboard/conversaciones",
    "/dashboard/promotions",
    "/dashboard/loyalty",
    "/dashboard/email-campaigns",
    "/dashboard/marketing/whatsapp",
    "/dashboard/settings",
    "/dashboard/settings/salon",
    "/dashboard/settings/cierres",
    "/dashboard/settings/rebooking",
    "/dashboard/settings/calendar-feeds",
    "/dashboard/settings/widget",
    "/dashboard/settings/domain",
    "/dashboard/settings/whatsapp",
    "/dashboard/settings/stripe",
    "/dashboard/settings/consent-forms",
    "/dashboard/clients/import",
    "/dashboard/copilot/usage",
    "/dashboard/analytics",
    "/dashboard/payments",
    "/dashboard/billing",
    "/dashboard/billing/invoices",
    "/dashboard/billing/invoices/new",
    "/dashboard/multi-location",
  ];
  const open = managementPages.filter((p) => !managersOnlyPage("staff", p));
  check("staff get the notice on every management page", open.length === 0, open);
  check("a trailing slash changes nothing", managersOnlyPage("staff", "/dashboard/services/"));

  const staffPages = [
    "/dashboard",
    "/dashboard/appointments",
    "/dashboard/appointments/apt-1",
    "/dashboard/clients",
    "/dashboard/clients/c-1",
    "/dashboard/wait-list",
    "/dashboard/mis-ausencias",
    "/dashboard/mis-comisiones",
    "/dashboard/pos",
    "/dashboard/compartir",
    "/dashboard/settings/seguridad",
    "/dashboard/settings/copiloto-voz",
    "/dashboard/notifications",
    "/dashboard/copilot",
    // "Ver perfil" from an appointment: a professional's profile.
    "/dashboard/professionals/pro-1",
  ];
  const shut = staffPages.filter((p) => managersOnlyPage("staff", p));
  check("staff keep their own screens", shut.length === 0, shut);
  const menuShut = links(navFor("staff")).filter((l) => managersOnlyPage("staff", l.href)).map((l) => l.href);
  check("no page of the staff menu shows the notice", menuShut.length === 0, menuShut);

  const managersShut = [...managementPages, ...staffPages].filter(
    (p) => managersOnlyPage("owner", p) || managersOnlyPage("admin", p),
  );
  check("the owner and admins never get it", managersShut.length === 0, managersShut);
  check(
    "before the user is read, nobody gets it (the page decides, as before)",
    !managersOnlyPage(null, "/dashboard/services") && !managersOnlyPage(undefined, "/dashboard/services"),
  );
  const pages = managementPages.filter(
    (p) => !/pro-1/.test(p) && !fs.existsSync(path.join(__dirname, "../app", p, "page.tsx")),
  );
  check("the management pages listed are real pages", pages.length === 0, pages);
}

console.log("the notice's texts");
{
  const messages = ["es", "en"].map((lang) => JSON.parse(fs.readFileSync(path.join(__dirname, "../messages", `${lang}.json`), "utf8")));
  check("Spanish first", messages[0].managersOnly?.title === "Esta sección es de la dirección del salón");
  check(
    "every key in es.json and en.json",
    ["title", "body", "home"].every((k) => messages.every((m) => typeof m.managersOnly?.[k] === "string" && m.managersOnly[k])),
  );
}

console.log("the header's title follows the page (it said Dashboard everywhere)");
{
  check("Inicio", pageTitleKey("/dashboard") === "nav.dashboard");
  check("an appointment's page is the agenda's", pageTitleKey("/dashboard/appointments/abc") === "nav.appointments");
  check("the most specific link wins", pageTitleKey("/dashboard/pos/products") === "nav.pos_products" && pageTitleKey("/dashboard/pos") === "nav.pos");
  check("a settings page of its own", pageTitleKey("/dashboard/settings/cierres") === "nav.closures");
  check("a trailing slash is the same page", pageTitleKey("/dashboard/clients/") === "nav.clients");
  check(
    "a page the menu does not list has no title",
    pageTitleKey("/dashboard/notifications") === null && pageTitleKey("/dashboard/settings/whatsapp") === null,
  );
}

console.log("every link has its translation and its page");
{
  const messages = ["es", "en"].map((lang) => JSON.parse(fs.readFileSync(path.join(__dirname, "../messages", `${lang}.json`), "utf8")));
  const lookup = (m: any, key: string) => key.split(".").reduce((o, k) => (o == null ? undefined : o[k]), m);
  const keys = [...links(DASHBOARD_NAV).map((l) => l.label), ...DASHBOARD_NAV.filter((e) => e.kind === "group").map((g) => g.label)];
  const missing = keys.flatMap((key) => messages.flatMap((m, i) => (typeof lookup(m, key) === "string" ? [] : [`${["es", "en"][i]}:${key}`])));
  check("labels exist in es.json and en.json", missing.length === 0, missing);

  const pages = links(DASHBOARD_NAV).filter((l) => !fs.existsSync(path.join(__dirname, "../app", l.href, "page.tsx")));
  check("every href is a page in app/", pages.length === 0, pages.map((l) => l.href));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
