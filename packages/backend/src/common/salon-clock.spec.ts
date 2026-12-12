import { isSalonLocalHour, salonLocalHour } from "./salon-clock";

describe("salonLocalHour", () => {
  const winter = new Date("2026-01-15T07:30:00Z");
  const summer = new Date("2026-07-15T07:30:00Z");

  it("is the hour on the salon's clock, summer and winter", () => {
    expect(salonLocalHour(winter, "Europe/Madrid")).toBe(8);
    expect(salonLocalHour(summer, "Europe/Madrid")).toBe(9);
    expect(salonLocalHour(winter, "Atlantic/Canary")).toBe(7);
    expect(salonLocalHour(summer, "Atlantic/Canary")).toBe(8);
    expect(salonLocalHour(winter, "America/Mexico_City")).toBe(1);
  });

  it("is 0 at midnight, not 24", () => {
    expect(salonLocalHour(new Date("2026-01-15T23:10:00Z"), "Europe/Madrid")).toBe(0);
  });

  it("falls back to the default country's clock", () => {
    expect(salonLocalHour(winter, null)).toBe(8);
    expect(salonLocalHour(winter, undefined)).toBe(8);
    expect(salonLocalHour(winter, "")).toBe(8);
    expect(salonLocalHour(winter, "Nowhere/Nothing")).toBe(8);
  });

  it("says whether it is a given hour there", () => {
    expect(isSalonLocalHour(winter, "Europe/Madrid", 8)).toBe(true);
    expect(isSalonLocalHour(winter, "Europe/Madrid", 9)).toBe(false);
  });
});
