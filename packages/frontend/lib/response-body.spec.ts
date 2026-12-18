/**
 * What the panel gets from a successful API answer with no body.
 *
 * Run with:
 *   npx ts-node --project tsconfig.test.json --transpile-only lib/response-body.spec.ts
 */
import { strict as assert } from "assert";
import { readJsonBody } from "./response-body";
import { apiClient } from "./api";

async function main() {
  const realFetch = globalThis.fetch;
  try {
    // A handler that returned null: 200 and an empty body.
    assert.equal(await readJsonBody(new Response("")), null);
    assert.equal(await readJsonBody(new Response(null, { status: 204 })), null);
    assert.deepEqual(await readJsonBody(new Response('{"a":1}')), { a: 1 });
    assert.equal(await readJsonBody(new Response("false")), false);
    await assert.rejects(readJsonBody(new Response("<html>")), SyntaxError);

    // The WhatsApp page of a salon that has not connected a number yet.
    globalThis.fetch = (async () => new Response("", { status: 200 })) as typeof fetch;
    assert.equal(await apiClient.getWhatsAppConnection(), null);
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log("✅ response-body.spec.ts: an empty answer is null");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
