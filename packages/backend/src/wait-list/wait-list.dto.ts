import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from "class-validator";
import { clientText as t } from "../translations/client-texts";

// "expired": closed by the system when its dates passed or it sat untouched
// too long (WaitListService.expireStale). Not set by hand.
export const WAIT_LIST_STATUSES = ["waiting", "notified", "cancelled", "fulfilled", "expired"] as const;
export type WaitListStatus = (typeof WAIT_LIST_STATUSES)[number];

// The service checks that dates are real days (2026-02-30 is refused) and
// not in the past; these only check the shape, in Spanish.
const DATE = { message: t("waitlist.form.dateInvalid") };

export class WaitListCreateDto {
  @IsUUID("all", { message: t("waitlist.form.clientRequired") })
  clientId!: string;

  @IsUUID("all", { message: t("waitlist.form.serviceRequired") })
  serviceId!: string;

  @IsOptional() @IsUUID("all", { message: t("waitlist.form.professionalInvalid") })
  professionalId?: string | null;

  /** The location she waits for (multi-local); none: any of them. */
  @IsOptional() @IsUUID("all", { message: t("waitlist.form.locationInvalid") })
  locationId?: string | null;

  @IsOptional() @IsDateString({}, DATE)
  earliestDate?: string | null;

  @IsOptional() @IsDateString({}, DATE)
  latestDate?: string | null;

  @IsOptional() @IsString() @MaxLength(500, { message: t("waitlist.form.notesTooLong") })
  notes?: string | null;
}

export class WaitListUpdateDto {
  @IsOptional() @IsIn(WAIT_LIST_STATUSES as unknown as string[], { message: t("waitlist.form.statusInvalid") })
  status?: WaitListStatus;

  @IsOptional() @IsDateString({}, DATE)
  earliestDate?: string | null;

  @IsOptional() @IsDateString({}, DATE)
  latestDate?: string | null;

  @IsOptional() @IsString() @MaxLength(500, { message: t("waitlist.form.notesTooLong") })
  notes?: string | null;
}

/** The slot being offered. All optional: without it the notice just says there is room. */
export class NotifyWaitListDto {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, DATE)
  date?: string;

  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: t("waitlist.form.timeInvalid") })
  time?: string;

  @IsOptional() @IsUUID("all", { message: t("waitlist.form.professionalInvalid") })
  professionalId?: string;

  /** Where the slot is (multi-local). None: the location she waits for, if she said one. */
  @IsOptional() @IsUUID("all", { message: t("waitlist.form.locationInvalid") })
  locationId?: string;
}

export class WaitListSettingsDto {
  @IsBoolean()
  autoNotify!: boolean;
}
