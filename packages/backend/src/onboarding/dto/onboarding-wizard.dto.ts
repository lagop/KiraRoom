import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { OpeningHoursDto } from "../../auth/dto/update-tenant.dto";
import { IsWorkingHours } from "../../professionals/working-hours-input";
import type { WorkingHoursEntry } from "../../appointments/working-hours";
import { clientText as t } from "../../translations/client-texts";

// Spanish messages: the wizard shows the server's text as it comes, and
// class-validator's own ("services.0.durationMinutes must not be less than
// 5") reached the owner (O14).
export class WizardServiceDto {
  @IsString({ message: t("onboarding.form.serviceNameInvalid") })
  @IsNotEmpty({ message: t("onboarding.form.serviceNameRequired") })
  @MaxLength(200, { message: t("onboarding.form.serviceNameTooLong") })
  name!: string;

  @Type(() => Number)
  @IsInt({ message: t("onboarding.form.durationInteger") })
  @Min(5, { message: t("onboarding.form.durationMin") })
  @Max(1440, { message: t("onboarding.form.durationMax") })
  durationMinutes!: number;

  /** Euros, as Service.price. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: t("onboarding.form.priceDecimals") })
  @Min(0, { message: t("onboarding.form.priceNegative") })
  @Max(1_000_000, { message: t("onboarding.form.priceTooHigh") })
  price!: number;

  @IsOptional()
  @IsString({ message: t("onboarding.form.descriptionInvalid") })
  @MaxLength(2000, { message: t("onboarding.form.descriptionTooLong") })
  description?: string;
}

export class WizardFirstAppointmentDto {
  @IsString({ message: t("onboarding.form.testClientNameInvalid") })
  @IsNotEmpty({ message: t("onboarding.form.testClientNameRequired") })
  @MaxLength(200, { message: t("onboarding.form.testClientNameTooLong") })
  clientName!: string;

  @IsString({ message: t("onboarding.form.testServiceRequired") })
  @IsNotEmpty({ message: t("onboarding.form.testServiceRequired") })
  @MaxLength(200, { message: t("onboarding.form.testServiceNameTooLong") })
  serviceName!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}/, { message: t("onboarding.form.testDateInvalid") })
  date!: string;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: t("onboarding.form.testTimeInvalid") })
  time!: string;
}

/** The week as the wizard sends it: a day the salon is closed is absent or null. */
export class WizardWorkingWeekDto {
  @IsOptional() @ValidateNested() @Type(() => OpeningHoursDto) mon?: OpeningHoursDto | null;
  @IsOptional() @ValidateNested() @Type(() => OpeningHoursDto) tue?: OpeningHoursDto | null;
  @IsOptional() @ValidateNested() @Type(() => OpeningHoursDto) wed?: OpeningHoursDto | null;
  @IsOptional() @ValidateNested() @Type(() => OpeningHoursDto) thu?: OpeningHoursDto | null;
  @IsOptional() @ValidateNested() @Type(() => OpeningHoursDto) fri?: OpeningHoursDto | null;
  @IsOptional() @ValidateNested() @Type(() => OpeningHoursDto) sat?: OpeningHoursDto | null;
  @IsOptional() @ValidateNested() @Type(() => OpeningHoursDto) sun?: OpeningHoursDto | null;
}

/**
 * Body of `POST /onboarding/wizard`. It was an inline type: services went
 * into createMany with any duration and price, and `workingHours` replaced
 * the salon's openingHours with whatever JSON was sent.
 */
export class SubmitOnboardingWizardDto {
  @IsOptional()
  @IsArray({ message: t("onboarding.form.servicesInvalid") })
  @ArrayMaxSize(50, { message: t("onboarding.form.servicesTooMany") })
  @ValidateNested({ each: true }) @Type(() => WizardServiceDto)
  services?: WizardServiceDto[];

  @IsOptional() @ValidateNested() @Type(() => WizardFirstAppointmentDto)
  firstAppointment?: WizardFirstAppointmentDto;

  /** One window per open day. Superseded by `openingHours`; still accepted. */
  @IsOptional() @ValidateNested() @Type(() => WizardWorkingWeekDto)
  workingHours?: WizardWorkingWeekDto;

  /**
   * The salon's week in the list format the settings page saves
   * ([{ day, openTime, closeTime }], several entries for a day being shifts),
   * so a salon that closes at midday can say so from the start. Used instead
   * of `workingHours` when both are sent; [] stores nothing.
   */
  @IsOptional() @IsWorkingHours()
  openingHours?: WorkingHoursEntry[];
}


/** Body of `POST /onboarding/events/booking-link-shared`: what was taken from Compartir. */
export class BookingLinkSharedDto {
  @IsOptional()
  @IsIn(["qr_download", "link_copy", "link_share", "widget_copy"], { message: t("onboarding.form.shareActionInvalid") })
  how?: "qr_download" | "link_copy" | "link_share" | "widget_copy";
}
