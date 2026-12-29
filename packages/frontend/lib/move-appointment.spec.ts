import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isDayBetween, splitMoveSlots } from "./move-appointment";

describe("the days and times of «Cambiar de día»", () => {
  it("takes the first and the last day, not the ones around them", () => {
    assert.equal(isDayBetween("2027-01-11", "2027-01-11", "2027-02-10"), true);
    assert.equal(isDayBetween("2027-02-10", "2027-01-11", "2027-02-10"), true);
    assert.equal(isDayBetween("2027-01-10", "2027-01-11", "2027-02-10"), false);
    assert.equal(isDayBetween("2027-02-11", "2027-01-11", "2027-02-10"), false);
  });

  it("an emptied or half-typed day is none", () => {
    assert.equal(isDayBetween("", "", ""), false);
    assert.equal(isDayBetween("2027-1-1", "", ""), false);
  });

  it("keeps apart the times that are with somebody else", () => {
    const slots = [
      { time: "10:00", other: false, cancellable: true },
      { time: "11:00", other: true, cancellable: true },
    ];
    assert.deepEqual(splitMoveSlots(slots), { same: [slots[0]], other: [slots[1]] });
  });
});
