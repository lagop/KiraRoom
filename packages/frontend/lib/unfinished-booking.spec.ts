/** Coming back to a booking left at the payment page. Run: npx ts-node --project tsconfig.test.json --transpile-only lib/unfinished-booking.spec.ts */
import { bookingTokenOf, forgetUnfinished, rememberUnfinished, unfinishedBooking } from "./unfinished-booking";

let fail = 0;
function check(label: string, ok: boolean) {
  console.log(`  ${ok ? "✓" : "✗"} ${label}`);
  if (!ok) fail++;
}
const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};
const now = Date.parse("2026-12-27T10:00:00Z");
const booking = {
  manageUrl: "https://app.kiraroom.net/public/cita/abc.def",
  holdUntil: "2026-12-27T10:36:00Z",
  serviceName: "Corte",
  date: "2027-01-08",
  time: "12:00",
};

const store = memory();
rememberUnfinished("nogal", booking, store);
check("is there while the slot is held", unfinishedBooking(store, "nogal", now)?.time === "12:00");
check("only at the salon it was made at", unfinishedBooking(store, "alba", now) === null);
check("is gone when the hold runs out", unfinishedBooking(store, "nogal", now + 40 * 60_000) === null);
rememberUnfinished("nogal", booking, store);
check("its token, to ask how it stands", bookingTokenOf(booking) === "abc.def");
forgetUnfinished(store, "nogal");
check("can be let go", unfinishedBooking(store, "nogal", now) === null);
rememberUnfinished("nogal", { ...booking, manageUrl: "https://evil.example/other" }, store);
check("only ever leads to a booking's page", unfinishedBooking(store, "nogal", now) === null);
rememberUnfinished("nogal", { ...booking, manageUrl: "javascript:alert(1)//public/cita/" }, store);
check("never a script", unfinishedBooking(store, "nogal", now) === null);
const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => {} };
rememberUnfinished("nogal", booking, broken);
check("a browser without storage breaks nothing", unfinishedBooking(broken, "nogal", now) === null);
if (fail) process.exit(1);
