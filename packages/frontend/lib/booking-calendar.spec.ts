import { clockAt, safeCalendar } from "./booking-calendar";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}

const google = "https://calendar.google.com/calendar/render?action=TEMPLATE&text=Corte";
const file = "https://api.kiraroom.net/api/v1/public/appointments/abc.def/cita.ics";
check("both links", safeCalendar({ google, file }), { google, file });
check("no file while the server has no public address", safeCalendar({ google, file: null }), { google, file: null });
check("another site's link is not shown", safeCalendar({ google: "https://example.com/", file }), null);
check("nor a script as the file", safeCalendar({ google, file: "javascript:alert(1)//cita.ics" }), { google, file: null });
check("nothing from an older server", safeCalendar(undefined), null);
check("a time on the client's clock", clockAt(new Date(2026, 11, 28, 10, 15).toISOString(), "es-ES"), "10:15");
check("a time on the salon's clock", clockAt("2027-03-28T08:15:00.000Z", "es-ES", "Europe/Madrid"), "10:15");
check("the Canaries' too, from anywhere", clockAt("2027-03-28T08:15:00.000Z", "es-ES", "Atlantic/Canary"), "09:15");
check("no time without an instant", clockAt(null, "es-ES"), null);
if (failed) process.exit(1);
