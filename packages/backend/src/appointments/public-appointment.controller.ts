import { Controller, GoneException, Get, Header, HttpCode, HttpStatus, NotFoundException, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { Public } from "../auth/decorators/public.decorator";
import { AppointmentsService } from "./appointments.service";
import { isAppointmentCancelToken } from "./public-cancel-link";
import { rebookUrl } from "../web-domain/rebook-url";
import { clientText as t } from "../translations/client-texts";

/**
 * "Cancelar mi cita": the link in the confirmation email and SMS of an
 * online booking (public-cancel-link.ts), so the client can cancel without
 * an account or a call, outside the salon's minCancelHours or within the
 * first minutes after booking.
 *
 * Public: whoever has the notice has the link, and the link is signed. GET
 * only describes, so a mail scanner that follows links cancels nothing; the
 * page's button sends the POST. No rescheduling here.
 */
@ApiTags("Appointments (public)")
@Public()
@Controller("public/appointments")
export class PublicAppointmentController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get(":token")
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: "The appointment a cancel link is for, and whether it can still be cancelled online" })
  async describe(@Param("token") token: string, @Query("salon") salon?: string) {
    const info = await this.appointments.describeCancelLink(token);
    // A good link whose booking is no more: one held for its payment, let go
    // unpaid. It is not a broken link; `salon` (from the link) says where
    // to book again.
    if (!info && isAppointmentCancelToken(token)) {
      throw new GoneException({
        statusCode: 410,
        code: "BOOKING_GONE",
        message: t("appointment.error.payTimeOver"),
        bookingUrl: typeof salon === "string" && /^[a-z0-9][a-z0-9-]{0,99}$/i.test(salon) ? rebookUrl(salon) : null,
      });
    }
    if (!info) throw new NotFoundException(t("appointment.error.linkInvalid"));
    return info;
  }

  /** "Añadir a mi calendario": the appointment as a calendar file (appointment-calendar.ts). */
  @Get(":token/cita.ics")
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Header("Content-Type", "text/calendar; charset=utf-8")
  @Header("Content-Disposition", 'attachment; filename="cita.ics"')
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({ summary: "The appointment as a calendar file, for the client's own calendar" })
  async calendar(@Param("token") token: string) {
    const file = await this.appointments.calendarFileFromLink(token);
    if (!file) throw new NotFoundException(t("appointment.error.linkInvalid"));
    return file;
  }

  @Post(":token/pay")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: "The payment page of a booking still held for its payment, to pay it" })
  async pay(@Param("token") token: string) {
    const out = await this.appointments.payAgainFromLink(token);
    if (!out) throw new GoneException(t("appointment.error.payTimeOver"));
    return out;
  }

  @Post(":token/cancel")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: "The client cancels her appointment from the link" })
  async cancel(@Param("token") token: string) {
    const info = await this.appointments.cancelFromLink(token);
    if (!info) throw new NotFoundException(t("appointment.error.linkInvalid"));
    return info;
  }
}
