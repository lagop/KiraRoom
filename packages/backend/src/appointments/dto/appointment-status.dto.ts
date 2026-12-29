import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsOptional, IsString, MaxLength } from "class-validator";
import { clientText as t } from "../../translations/client-texts";

/**
 * Bodies of PUT /appointments/:id/cancel and /complete. They were read as a
 * bare `@Body("reason")` / `@Body("notes")`, which the ValidationPipe does
 * not check: any type and any length went into the row (and, for the
 * reason, into the client's cancellation notice).
 */

export const CANCEL_REASON_MAX = 1000;
export const COMPLETION_NOTES_MAX = 5000;

export class CancelAppointmentDto {
  @ApiPropertyOptional({ maxLength: CANCEL_REASON_MAX })
  @IsOptional()
  @IsString({ message: t("appointment.form.reasonInvalid") })
  @MaxLength(CANCEL_REASON_MAX, {
    message: t("appointment.form.reasonTooLong", { max: CANCEL_REASON_MAX }),
  })
  reason?: string;

  @ApiPropertyOptional({
    description:
      "The salon keeps what the client paid online (a late cancellation it charges for). Without it, cancelling gives the online payment back in full.",
  })
  @IsOptional()
  @IsBoolean({ message: t("appointment.form.keepOnlinePaymentInvalid") })
  keepOnlinePayment?: boolean;
}

export class NoShowAppointmentDto {
  @ApiPropertyOptional({
    description: "Give the client back what she paid online. Without it, the salon keeps it.",
  })
  @IsOptional()
  @IsBoolean({ message: t("appointment.form.refundOnlinePaymentInvalid") })
  refundOnlinePayment?: boolean;
}

export class CompleteAppointmentDto {
  @ApiPropertyOptional({ maxLength: COMPLETION_NOTES_MAX })
  @IsOptional()
  @IsString({ message: t("appointment.form.notesInvalid") })
  @MaxLength(COMPLETION_NOTES_MAX, {
    message: t("appointment.form.notesTooLong", { max: COMPLETION_NOTES_MAX }),
  })
  notes?: string;
}
