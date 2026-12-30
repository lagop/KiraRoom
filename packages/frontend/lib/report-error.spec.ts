import { buildReport, MAX_REPORTS_PER_PAGE, shouldSend } from "./report-error";

let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  console.log(`${ok ? "  ok" : "FAIL"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}`}`);
  if (!ok) failed++;
}

console.log("what is sent when a screen breaks");
{
  const e = Object.assign(new TypeError("x is undefined"), { digest: "123" });
  const r = buildReport("render", e, "/dashboard/pos");
  check("the error, its name, the screen and the reference", r?.message === "TypeError: x is undefined" && r.path === "/dashboard/pos" && r.digest === "123" && !!r.stack, r);
  check("a text thrown as it is", buildReport("unhandledrejection", "boom")?.message === "boom");
  check("nothing for nothing", [undefined, null, {}, 0, ""].every((x) => buildReport("unhandledrejection", x) === null));
  check("a very long one is cut", buildReport("error", new Error("a".repeat(9999)))!.message.length === 1000);
}

console.log("what is not");
{
  for (const m of ["Failed to fetch", "Load failed", "Script error.", "ResizeObserver loop completed with undelivered notifications.", "Loading chunk 5 failed."]) {
    check(m, buildReport("error", new Error(m)) === null);
  }
  check("a tab left open across a new version", buildReport("render", Object.assign(new Error("x"), { name: "ChunkLoadError" })) === null);
  const refused = Object.assign(new Error("No puedes"), { name: "ApiError", status: 403 });
  check("a refusal of the API nobody caught", buildReport("unhandledrejection", refused) === null);
  check("the same one if it took the page down", buildReport("render", refused) !== null);
}

console.log("how many times");
{
  const already = new Set<string>();
  const one = { kind: "error" as const, message: "a", path: "/x" };
  check("each error once", shouldSend(one, already) && !shouldSend(one, already));
  let n = 1;
  for (let i = 0; i < 50; i++) if (shouldSend({ ...one, message: `m${i}` }, already)) n++;
  check("and no more than a few", n === MAX_REPORTS_PER_PAGE, n);
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
