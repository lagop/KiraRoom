/**
 * What the receptionist is told about "now", on every turn.
 *
 * It used to get a bare UTC instant ("[2026-09-29T11:29:03.123Z]") and had to
 * work out the salon's local date, the weekday and every "el jueves" itself.
 * In a real chat it offered "25 de septiembre" and "2 de octubre" as the next
 * Thursdays -- neither is one, and the first had already passed. So the
 * server does the calendar: today's date and time in the salon's timezone,
 * with the weekday, and the next two weeks spelled out.
 *
 * It rides on the user turn, not in the system prompt, so the cacheable
 * prefix stays byte-stable.
 */
export function salonClock(now: Date, timeZone: string, language: string, days = 14): string {
  const locale = language === 'en' ? 'en-GB' : 'es-ES';
  const tz = timeZone || 'Europe/Madrid';

  const today = new Intl.DateTimeFormat(locale, {
    timeZone: tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);
  const time = new Intl.DateTimeFormat(locale, {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  const isoDay = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const weekday = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long' });

  // Calendar days counted from the salon's date, not from the instant: at
  // 23:30 before the clocks go forward, "now + 24 h" skips a whole day.
  const today0 = Date.parse(`${isoDay(now)}T12:00:00.000Z`);
  const upcoming: string[] = [];
  for (let i = 1; i <= days; i++) {
    const d = new Date(today0 + i * 86_400_000);
    upcoming.push(`${weekday.format(d)} ${d.toISOString().slice(0, 10)}`);
  }

  return language === 'en'
    ? `[Now at the salon: ${today}, ${time} (${tz}). Today is ${isoDay(now)}. ` +
        `Next days: ${upcoming.join(', ')}. Use these dates; do not work weekdays out yourself. The list is not a booking limit: for a later date, check_availability says whether it can be booked.]`
    : `[Ahora en el salón: ${today}, ${time} (${tz}). Hoy es ${isoDay(now)}. ` +
        `Próximos días: ${upcoming.join(', ')}. Usa estas fechas; no calcules tú los días de la semana. La lista no es un límite de reserva: para una fecha posterior, check_availability dice si se puede reservar.]`;
}
