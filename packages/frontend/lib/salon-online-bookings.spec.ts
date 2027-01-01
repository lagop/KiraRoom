import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { onlineBookingsLevel, parseOnlineBookingsLimit } from "./salon-online-bookings";

describe("the limit typed in the console", () => {
  it("a whole number in the server's range", () => {
    assert.equal(parseOnlineBookingsLimit(" 400 "), 400);
    assert.equal(parseOnlineBookingsLimit("10"), 10);
    assert.equal(parseOnlineBookingsLimit("5000"), 5000);
  });
  it("anything else is not one", () => {
    for (const typed of ["", "9", "5001", "1e3", "-20", "40.5", "40,5", "mil"]) assert.equal(parseOnlineBookingsLimit(typed), null);
  });
});

describe("how close a salon is to it", () => {
  it("high from half of it, reached at it", () => {
    const at = (made: number) => onlineBookingsLevel({ made, limit: 150, warnAt: 75 });
    assert.deepEqual([at(0), at(74), at(75), at(149), at(150), at(151)], ["ok", "ok", "high", "high", "reached", "reached"]);
  });
});
