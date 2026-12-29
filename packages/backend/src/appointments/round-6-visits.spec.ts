import { GoneException, NotFoundException } from "@nestjs/common";
import { PublicAppointmentController } from "./public-appointment.controller";
import { appointmentCancelToken, heldBookingUrl } from "./public-cancel-link";
import { visitServiceName, withVisitName } from "./appointment-snapshot";
import { startsAfter } from "./working-hours";

/** What the simulation of a salon's first month found (round 6). */
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const SIGNING = "signing-key-of-the-tests";

describe("the link of a booking let go unpaid", () => {
  const before = process.env.JWT_SECRET;
  beforeAll(() => {
    process.env.JWT_SECRET = SIGNING;
  });
  afterAll(() => {
    if (before === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = before;
  });
  const controller = new PublicAppointmentController({ describeCancelLink: async () => null } as any);
  const answer = async (token: string, salon?: string) => controller.describe(token, salon).catch((e) => e);

  it("says the time to pay is over, and where to book again", async () => {
    const e = await answer(appointmentCancelToken(ID, SIGNING), "salon-aurora");
    expect(e).toBeInstanceOf(GoneException);
    expect(e.getResponse()).toMatchObject({ code: "BOOKING_GONE", bookingUrl: expect.stringContaining("salon-aurora") });
  });

  it("takes no address from the link, only a salon's name", async () => {
    const e = await answer(appointmentCancelToken(ID, SIGNING), "https://evil.example");
    expect(e.getResponse().bookingUrl).toBeNull();
  });

  it("a link nobody signed is still a broken link", async () => {
    expect(await answer("nonsense", "salon-aurora")).toBeInstanceOf(NotFoundException);
  });

  it("the link names the salon", () => {
    expect(heldBookingUrl(ID, "salon-aurora")).toMatch(/\?salon=salon-aurora$/);
    expect(heldBookingUrl(ID, null)).not.toContain("?");
  });
});

describe("what a visit is called", () => {
  const visit = {
    serviceName: "Color raíz",
    service: { name: "Color raíz (nuevo)" },
    services: [
      { serviceName: "Peinado", status: "active", type: "active", order: 3 },
      { serviceName: "Color raíz", status: "active", type: "active", order: 1 },
      { serviceName: "Reposo", status: "active", type: "processing", order: 2 },
      { serviceName: "Manicura", status: "cancelled", type: "active", order: 4 },
    ],
  };
  it("names every service in order, neither waiting time nor cancelled ones", () => {
    expect(visitServiceName(visit, "Servicio")).toBe("Color raíz + Peinado");
    expect(withVisitName(visit as any).service?.name).toBe("Color raíz + Peinado");
  });
  it("one service, or none loaded: the one booked", () => {
    expect(visitServiceName({ ...visit, services: null }, "Servicio")).toBe("Color raíz");
    expect(visitServiceName(null, "Servicio")).toBe("Servicio");
  });
});

describe("startsAfter", () => {
  it("is bookable from the day she starts", () => {
    const hireDate = new Date("2027-01-20T00:00:00.000Z");
    expect(startsAfter({ hireDate }, "2027-01-19")).toBe(true);
    expect(startsAfter({ hireDate }, "2027-01-20")).toBe(false);
    expect(startsAfter({ hireDate: null }, "2027-01-01")).toBe(false);
  });
});
