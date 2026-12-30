import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { dialable } from "./trial-calls";

describe("dialable", () => {
  it("leaves only what a phone dials", () => {
    assert.equal(dialable("+34 600 11 22 33"), "+34600112233");
    assert.equal(dialable("(91) 555-01-02"), "915550102");
    assert.equal(dialable("600+112233"), "600112233");
  });
  it("nothing to dial", () => {
    for (const p of [null, undefined, "", "no tiene", "+34"]) assert.equal(dialable(p), null);
  });
});
