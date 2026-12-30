import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lastDayLabel } from "./last-day";

const t = (key: string, params?: Record<string, unknown>) => `${key.split(".").pop()} ${params?.date}`;

describe("lastDayLabel", () => {
  const day = "2027-03-15T00:00:00.000Z";
  it("ahead, and that same day, it is the last day", () => {
    assert.equal(lastDayLabel(day, "es-ES", t as any, "2027-03-01"), "lastDayOn 15 mar 2027");
    assert.equal(lastDayLabel(day, "es-ES", t as any, "2027-03-15"), "lastDayOn 15 mar 2027");
  });
  it("once past, they have left", () => {
    assert.equal(lastDayLabel(day, "es-ES", t as any, "2027-03-16"), "leftOn 15 mar 2027");
  });
});
