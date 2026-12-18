/**
 * `t` is the same function from one render to the next. Screens list it in
 * the dependencies of the effect that loads their data: a new one on every
 * render made Conversaciones, Reseñas, Fidelización... load without end.
 *
 * Run with:
 *   npx ts-node --project tsconfig.test.json --transpile-only lib/stable-translations.spec.ts
 */
import { strict as assert } from "assert";
import { createElement, useState } from "react";
import { renderToString } from "react-dom/server";
import { useTenantTranslations, useTranslations } from "./use-translation";

/** What the hook returned on each of three renders of one component. */
function acrossRenders<T>(useHook: () => T): T[] {
  const seen: T[] = [];
  function Probe() {
    const [n, setN] = useState(0);
    seen.push(useHook());
    if (n < 2) setN(n + 1);
    return null;
  }
  renderToString(createElement(Probe));
  return seen;
}

const plain = acrossRenders(() => useTranslations());
assert.equal(plain.length, 3, "rendered three times");
assert.equal(new Set(plain).size, 1, "useTranslations: the same t on every render");
assert.equal(plain[0]("receptionistInbox.loadError") === "receptionistInbox.loadError", false, "t still finds its texts");

const tenant = acrossRenders(() => useTenantTranslations().t);
assert.equal(tenant.length, 3, "rendered three times");
assert.equal(new Set(tenant).size, 1, "useTenantTranslations: the same t on every render");

console.log("✅ stable-translations.spec.ts: t does not change between renders");
