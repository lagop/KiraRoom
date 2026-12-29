/**
 * What the appointments page asks for: the day, the month or Inicio's list,
 * never the whole salon.
 */
import {
  appointmentsListQuery, isWholeDay,
  clientAppointmentsQuery,
  monthRange,
  shiftMonth,
} from "./appointments-list-query";

let fail = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) fail++;
  console.log(ok ? `  ✓ ${label}` : `  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`);
}
const month = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}`;
const view = { focus: null, day: "", month: new Date(2027, 1, 14), today: "2027-01-05" };

console.log("\n[shiftMonth] the end of a long month skips none");
check("31 January, next: February", month(shiftMonth(new Date(2027, 0, 31), 1)), "2027-2");
check("31 March, previous: February", month(shiftMonth(new Date(2027, 2, 31), -1)), "2027-2");
check("31 December, next: January of the next year", month(shiftMonth(new Date(2026, 11, 31), 1)), "2027-1");
check("1 January, previous: December of the last one", month(shiftMonth(new Date(2027, 0, 1), -1)), "2026-12");

console.log("\n[monthRange]");
check("February", monthRange(new Date(2027, 1, 14)), { startDate: "2027-02-01", endDate: "2027-02-28T23:59:59.999Z" });
check("a leap February", monthRange(new Date(2028, 1, 1)), { startDate: "2028-02-01", endDate: "2028-02-29T23:59:59.999Z" });
check("December", monthRange(new Date(2026, 11, 31)), { startDate: "2026-12-01", endDate: "2026-12-31T23:59:59.999Z" });

console.log("\n[appointmentsListQuery] always bounded");
check("a day", appointmentsListQuery({ ...view, day: "2027-01-05" }), { startDate: "2027-01-05", endDate: "2027-01-05T23:59:59.999Z" });
check("a year half typed is not a day yet", ["0002-03-28", "0202-03-28", "20271-03-28", "2027-03-28"].map(isWholeDay), [false, false, false, true]);
check("no day: the month shown", appointmentsListQuery(view), { startDate: "2027-02-01", endDate: "2027-02-28T23:59:59.999Z" });
check("to confirm: from today", appointmentsListQuery({ ...view, focus: "pending" }), { status: "pending", startDate: "2027-01-05" });
check("to charge: up to today", appointmentsListQuery({ ...view, focus: "unpaid" }), { unpaid: "true", endDate: "2027-01-05T23:59:59.999Z" });
check("past and not closed: up to yesterday", appointmentsListQuery({ ...view, focus: "unclosed" }), {
  unclosed: "true",
  endDate: "2027-01-04T23:59:59.999Z",
});
check("on 1 January, up to 31 December", appointmentsListQuery({ ...view, focus: "unclosed", today: "2027-01-01" }).endDate, "2026-12-31T23:59:59.999Z");
check("a client in a month", clientAppointmentsQuery("  Ana ", new Date(2026, 7, 3)), {
  searchQuery: "Ana",
  startDate: "2026-08-01",
  endDate: "2026-08-31T23:59:59.999Z",
});

if (fail) {
  console.log(`\n${fail} failed`);
  process.exit(1);
}
