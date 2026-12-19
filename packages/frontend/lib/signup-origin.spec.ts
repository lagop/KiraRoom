import fs from "fs";
import path from "path";
import { HEARD_FROM_OPTIONS, signupOriginFromSearch } from "./signup-origin";
import { channelLabel } from "./console-activation";
import { founderPlanPrice } from "./billing-plan";

let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  console.log(`${ok ? "  ok" : "FAIL"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}`}`);
  if (!ok) failed++;
}

console.log("where a signup came from");
{
  const o = signupOriginFromSearch("?plan=pro&utm_source=instagram&utm_medium=&ref=ABCDEFGH");
  check("the link's channel and code, and nothing empty", JSON.stringify(o) === '{"utmSource":"instagram","referralCode":"ABCDEFGH"}', o);
  check("no link, nothing", JSON.stringify(signupOriginFromSearch("")) === "{}" && JSON.stringify(signupOriginFromSearch(null)) === "{}");
  check("a very long value is cut", signupOriginFromSearch("?utm_source=" + "a".repeat(999)).utmSource?.length === 200);
}

console.log("the answers");
{
  const backend = fs.readFileSync(path.join(__dirname, "../../backend/src/growth/signup-origin.ts"), "utf8");
  const list = backend.match(/HEARD_FROM_OPTIONS = \[([^\]]+)\]/)![1].match(/"[a-z]+"/g)!.map((s) => s.slice(1, -1));
  check("are the ones the server takes", list.join() === HEARD_FROM_OPTIONS.join(), list);
  for (const lang of ["es", "en"]) {
    const m = JSON.parse(fs.readFileSync(path.join(__dirname, "../messages", `${lang}.json`), "utf8"));
    const missing = HEARD_FROM_OPTIONS.filter((o) => typeof m.signup.heardFrom.options[o] !== "string");
    check(`have their text in ${lang}`, missing.length === 0, missing);
  }
}

console.log("a channel in the console");
{
  const t = (key: string) => (key === "saas.activation.channel_visita" ? "Visita" : key);
  check("with its name, or as it is", channelLabel("visita", t) === "Visita" && channelLabel("gestoria-ruiz", t) === "gestoria-ruiz");
}

console.log("the founder price in Plan y suscripción");
{
  const pro = { id: "pro", price: 7900 };
  check("Pro costs what she was given", founderPlanPrice(pro, { founderPriceCents: 4900 }) === 4900);
  check("no other plan does", founderPlanPrice({ id: "empresa", price: 14900 }, { founderPriceCents: 4900 }) === null);
  check("without it, the list price", founderPlanPrice(pro, { founderPriceCents: null }) === null && founderPlanPrice(pro, undefined) === null);
  check("never more than the list price", founderPlanPrice(pro, { founderPriceCents: 9900 }) === null);
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
