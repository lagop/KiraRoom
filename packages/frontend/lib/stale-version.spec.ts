import { shouldReloadForNewVersion } from "./stale-version";

let failed = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? "  ok" : "FAIL"} ${name}`);
  if (!ok) failed++;
}

const chunk = Object.assign(new Error("Loading chunk 123 failed."), { name: "ChunkLoadError" });

console.log("a page of an older version");
check("a file that is gone loads the page again", shouldReloadForNewVersion(chunk, "navigate"));
check("also opened with the back button", shouldReloadForNewVersion(chunk, "back_forward"));
check("Turbopack's words for it", shouldReloadForNewVersion(new Error("Failed to load chunk /_next/static/chunks/a.js from module 1"), "navigate"));
check("Safari's words for it", shouldReloadForNewVersion(new TypeError("Importing a module script failed."), "navigate"));
check("once: not when it already comes from a reload", !shouldReloadForNewVersion(chunk, "reload"));
check("not when the browser does not say", !shouldReloadForNewVersion(chunk, undefined));
check("any other fault shows the error screen", !shouldReloadForNewVersion(new TypeError("x is undefined"), "navigate"));
check("nothing thrown", !shouldReloadForNewVersion(null, "navigate"));

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
