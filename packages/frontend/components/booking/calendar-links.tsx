import { CalendarPlus } from "lucide-react";
import { publicPageText as t } from "@/lib/translate";
import type { BookingCalendar } from "@/lib/booking-calendar";

/**
 * "Añadir a mi calendario", where a client sees her appointment booked: the
 * salon's page, the widget and her appointment's page. Google Calendar's
 * form, or a calendar file for the iPhone, Outlook and the rest.
 */
export function CalendarLinks({ calendar }: { calendar: BookingCalendar | null }) {
  if (!calendar) return null;
  const button =
    "inline-flex items-center justify-center rounded-lg border border-purple-200 px-4 py-2 text-sm font-medium text-purple-700 hover:bg-purple-50";
  return (
    <div data-test="calendar-links" className="space-y-2">
      <p className="flex items-center justify-center gap-2 text-sm text-gray-600">
        <CalendarPlus className="h-4 w-4 text-purple-600" aria-hidden="true" />
        {t("publicPages.calendar.title")}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <a href={calendar.google} target="_blank" rel="noopener noreferrer" className={button}>
          {t("publicPages.calendar.google")}
        </a>
        {calendar.file && (
          <a href={calendar.file} className={button}>
            {t("publicPages.calendar.file")}
          </a>
        )}
      </div>
    </div>
  );
}
