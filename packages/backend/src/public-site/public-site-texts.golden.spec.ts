/**
 * What a client is told when she tries to book online at a salon that is not
 * ready yet (no service to book online, or nobody to book with), word by word.
 *
 * This text was typed into the code; it is now read from the catalogue
 * (translations/locales/publicsite.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a client reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import { assertSalonBookingReady, SALON_NOT_READY_MESSAGE, salonNotReadyError } from "./booking-availability";

describe("what the public booking page answers with (golden, taken before the move to the catalogue)", () => {
  it("the salon is not ready to take online bookings", async () => {
    const nothing = { service: { findFirst: async () => null }, professional: { findFirst: async () => null } };
    const refused = await assertSalonBookingReady(nothing, "t1").then(
      () => "nothing refused",
      (err) => err.getResponse(),
    );
    expect({
      text: SALON_NOT_READY_MESSAGE,
      refusal: salonNotReadyError().getResponse(),
      refused,
    }).toMatchSnapshot();
  });
});
