/**
 * The home's «Primeros pasos» card: who sees it, while the salon is new,
 * which steps are ticked, and «¡Todo listo!» once.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/first-steps.spec.ts
 */
import * as fs from "fs";
import * as path from "path";
import {
  firstStepsAllDoneKey,
  firstStepsDismissKey,
  firstStepsProgress,
  firstStepsView,
  isNewSalon,
  type FirstStepsHome,
  type FirstStepsInput,
  type FirstStepsState,
} from "./first-steps";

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

const now = new Date("2026-12-09T10:00:00.000Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86400000).toISOString();

const state = (detect: Record<string, boolean> = {}, steps: FirstStepsState["steps"] = {}): FirstStepsState => ({
  steps,
  detectResults: detect,
});
const home = (over: Partial<FirstStepsHome> = {}): FirstStepsHome => ({
  signedUpAt: daysAgo(1),
  testBookingMade: false,
  ...over,
});
const input = (over: Partial<FirstStepsInput> = {}): FirstStepsInput => ({
  role: "owner",
  readOnly: false,
  state: state(),
  home: home(),
  dismissed: false,
  allDoneSeen: false,
  now,
  ...over,
});

console.log("which steps are ticked");
const none = firstStepsProgress(state(), home());
check("nothing done", !none.share_link && !none.test_booking && !none.import_clients, none);
check("link shared (widget_qr_setup detected)", firstStepsProgress(state({ widget_qr_setup: true }), home()).share_link);
check(
  "link step stored done",
  firstStepsProgress(state({}, { widget_qr_setup: { status: "done" } }), home()).share_link,
);
check(
  "link step skipped in the checklist counts as settled",
  firstStepsProgress(state({}, { widget_qr_setup: { status: "skipped" } }), home()).share_link,
);
check("test booking made", firstStepsProgress(state(), home({ testBookingMade: true })).test_booking);
check("a real appointment ticks the test booking", firstStepsProgress(state({ first_booking: true }), home()).test_booking);
check(
  "a skipped first_booking does not tick the test booking",
  !firstStepsProgress(state({}, { first_booking: { status: "skipped" } }), home()).test_booking,
);
check("clients there (clients_import detected)", firstStepsProgress(state({ clients_import: true }), home()).import_clients);
check(
  "clients step skipped counts as settled",
  firstStepsProgress(state({}, { clients_import: { status: "skipped" } }), home()).import_clients,
);

console.log("a new salon");
check("day 1, no appointment: new", isNewSalon(state(), home(), now));
check("day 1, a real appointment already: still new (under 14 days)", isNewSalon(state({ first_booking: true }), home(), now));
check("day 13 with an appointment: new", isNewSalon(state({ first_booking: true }), home({ signedUpAt: daysAgo(13.9) }), now));
check("day 14 with an appointment: not new", !isNewSalon(state({ first_booking: true }), home({ signedUpAt: daysAgo(14) }), now));
check("day 40 with no appointment ever: still new", isNewSalon(state(), home({ signedUpAt: daysAgo(40) }), now));
check("no signup date and an appointment: not new", !isNewSalon(state({ first_booking: true }), home({ signedUpAt: null }), now));

console.log("what the card shows");
check("owner, new salon: the steps", firstStepsView(input()) === "steps");
check("admin: the steps", firstStepsView(input({ role: "admin" })) === "steps");
check("staff: hidden", firstStepsView(input({ role: "staff" })) === "hidden");
check("role not read yet: hidden", firstStepsView(input({ role: undefined })) === "hidden");
check("read-only salon: hidden", firstStepsView(input({ readOnly: true })) === "hidden");
check("hidden with its button: hidden", firstStepsView(input({ dismissed: true })) === "hidden");
check("still loading: hidden", firstStepsView(input({ state: null })) === "hidden" && firstStepsView(input({ home: undefined })) === "hidden");
check(
  "an established salon: hidden",
  firstStepsView(input({ state: state({ first_booking: true }), home: home({ signedUpAt: daysAgo(90) }) })) === "hidden",
);
const allDone = { state: state({ widget_qr_setup: true, clients_import: true }), home: home({ testBookingMade: true }) };
check("all three done: «¡Todo listo!»", firstStepsView(input(allDone)) === "all_done");
check("all three done, already shown: hidden", firstStepsView(input({ ...allDone, allDoneSeen: true })) === "hidden");
check("two of three: still the steps", firstStepsView(input({ ...allDone, home: home() })) === "steps");

console.log("storage keys");
check("per salon", firstStepsDismissKey("t1") !== firstStepsDismissKey("t2") && firstStepsAllDoneKey("t1").endsWith("t1"));
check("dismissed and all-done differ", firstStepsDismissKey("t1") !== firstStepsAllDoneKey("t1"));

console.log("messages and links");
for (const lang of ["es", "en"]) {
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, `../messages/${lang}.json`), "utf8"));
  const f = m.firstSteps ?? {};
  const keys = [
    "title",
    "subtitle",
    "progress",
    "dismiss",
    "done",
    "share_title",
    "share_desc",
    "copy",
    "copied",
    "whatsapp",
    "qr",
    "link_error",
    "test_title",
    "test_desc",
    "test_cta",
    "import_title",
    "import_desc",
    "import_cta",
    "all_done_title",
    "all_done_body",
    "close",
  ];
  const missing = keys.filter((k) => typeof f[k] !== "string");
  check(`${lang}: card texts`, missing.length === 0, missing);
}
const es = JSON.parse(fs.readFileSync(path.join(__dirname, "../messages/es.json"), "utf8"));
check("es: never «dueña»", !JSON.stringify(es.firstSteps ?? {}).toLowerCase().includes("dueña"));
for (const href of ["/dashboard/onboarding", "/dashboard/clients/import"]) {
  check(`${href} is a page`, fs.existsSync(path.join(__dirname, "../app", href, "page.tsx")));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
