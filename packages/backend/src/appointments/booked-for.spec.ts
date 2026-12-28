import { bookedForName, visitorForEmail, visitorLabel } from "./booked-for";

/** An online booking made for somebody else than the client it goes to: whose name is kept, and how it is shown. */
describe("bookedForName", () => {
  it("is the name typed, when the file found by phone is another person's", () => {
    expect(bookedForName({ firstName: "Leire", lastName: " Ramos " }, "Itziar")).toBe("Leire Ramos");
    expect(bookedForName({ firstName: "Leire" }, "Itziar")).toBe("Leire");
  });

  it("is null for the client herself, however she writes her name", () => {
    expect(bookedForName({ firstName: "itziár", lastName: "Ramos" }, "Itziar")).toBeNull();
    expect(bookedForName({ firstName: "Mari" }, "Mari Carmen")).toBeNull();
    expect(bookedForName(undefined, "Itziar")).toBeNull();
    expect(bookedForName({ firstName: "" }, "Itziar")).toBeNull();
  });

  it("never stores more than 100 characters", () => {
    expect(bookedForName({ firstName: "x".repeat(300) }, "Ana")).toHaveLength(100);
  });
});

describe("visitorLabel", () => {
  const client = { firstName: "Itziar", lastName: "Ramos" };
  it("names who comes and, in brackets, whose record it is on", () => {
    expect(visitorLabel({ bookedForName: "Leire Ramos", client })).toBe("Leire Ramos (Itziar Ramos)");
    expect(visitorLabel({ client })).toBe("Itziar Ramos");
    expect(visitorLabel({ bookedForName: null, client: null })).toBe("Cliente");
    expect(visitorLabel({ client: null }, "")).toBe("");
  });
  it("goes in the client's email only when it is not her", () => {
    expect(visitorForEmail({ bookedForName: "Leire Ramos" })).toEqual({ bookedForName: "Leire Ramos" });
    expect(visitorForEmail({ bookedForName: null })).toEqual({});
  });
});
