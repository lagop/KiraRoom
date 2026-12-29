import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsEmail,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { PHONE_PATTERN } from "../../common/phone";
import { clientText as t } from "../../translations/client-texts";
import { AppointmentServiceItemDto } from "./update-appointment.dto";

/**
 * Request bodies for POST /appointments (public) and POST /appointments/staff.
 *
 * Both routes used to take a TypeScript interface, which the ValidationPipe
 * cannot check: a missing field arrived as `undefined`, and Prisma drops an
 * `undefined` filter. `client.findFirst({ where: { email: undefined, tenantId } })`
 * matched the salon's first client, so an anonymous booking without an email
 * landed in someone else's name; a missing professionalId matched the first
 * professional of any salon.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// Messages in Spanish: the booking forms show them to the client as they
// arrive, and "phone must be a phone number" reached people booking a
// haircut. NestJS puts a nested field's path in front ("clientInfo."); the
// frontend strips it (lib/public-booking.ts, bookingErrorMessage).
const PHONE_INVALID = t("appointment.form.phoneInvalid");
const PHONE_TOO_LONG = t("appointment.form.phoneTooLong");
const EMAIL_INVALID = t("appointment.form.emailInvalid");

/** No web address: "https:", "//", "www." or a common ending ("oferta.com"). "M.Carmen" is a name. */
const NO_LINK = /^(?!.*(https?:|\/\/|www\.|[\w-]{2,}\.(com|net|org|es|eu|cat|info|io|co|ru|cn|xyz|top|link|click|me|ly|gl|app|dev|site|online|shop|store|biz|club)(?![a-záéíóúñü]))).*$/is;

class ClientNameDto {
  @ApiProperty()
  @IsString({ message: t("appointment.form.firstNameMissing") })
  @MinLength(1, { message: t("appointment.form.firstNameMissing") })
  @MaxLength(100, { message: t("appointment.form.firstNameTooLong", { max: 100 }) })
  firstName!: string;

  @ApiProperty()
  @IsString({ message: t("appointment.form.lastNameInvalid") })
  @MaxLength(100, { message: t("appointment.form.lastNameTooLong", { max: 100 }) })
  lastName!: string;
}

// The two classes below share only the name on purpose: class-validator
// merges an ancestor's rules, and an inherited ValidateIf would switch off
// the online form's "phone is required".

/** The dashboard: email or phone, one of them identifies the client. */
export class BookingClientInfoDto extends ClientNameDto {
  @ApiPropertyOptional()
  @ValidateIf((o) => !!o.email || !o.phone)
  @IsEmail({}, { message: EMAIL_INVALID })
  email?: string;

  @ApiPropertyOptional()
  @ValidateIf((o) => !!o.phone || !o.email)
  @Matches(PHONE_PATTERN, { message: PHONE_INVALID })
  @MaxLength(30, { message: PHONE_TOO_LONG })
  phone?: string;
}

/**
 * Who books online, on the site or through the chat: a phone is required --
 * it is how the salon reaches them about a last-minute change -- and the
 * email is optional. Asking for an email in the chat was friction, and typed
 * addresses came out incomplete ("irene.ensayo@").
 */
export class OnlineClientInfoDto extends ClientNameDto {
  // The confirmation email greets with it, to whatever address was typed: a
  // name with a link in it made the salon's email carry someone else's advert.
  // Redeclaring a field drops the rules it inherits, so they are repeated.
  @ApiProperty()
  @IsString({ message: t("appointment.form.firstNameMissing") })
  @MinLength(1, { message: t("appointment.form.firstNameMissing") })
  @MaxLength(100, { message: t("appointment.form.firstNameTooLong", { max: 100 }) })
  @Matches(NO_LINK, { message: t("appointment.form.nameHasLink") })
  declare firstName: string;

  @ApiProperty()
  @IsString({ message: t("appointment.form.lastNameInvalid") })
  @MaxLength(100, { message: t("appointment.form.lastNameTooLong", { max: 100 }) })
  @Matches(NO_LINK, { message: t("appointment.form.nameHasLink") })
  declare lastName: string;

  @ApiProperty()
  @IsDefined({ message: t("appointment.form.phoneRequired") })
  @Matches(PHONE_PATTERN, { message: PHONE_INVALID })
  @MaxLength(30, { message: PHONE_TOO_LONG })
  phone!: string;

  @ApiPropertyOptional()
  @ValidateIf((o) => o.email !== undefined && o.email !== null && o.email !== "")
  @IsEmail({}, { message: EMAIL_INVALID })
  email?: string;
}

class BookingSlotDto {
  @ApiProperty()
  @IsUUID(undefined, { message: t("appointment.form.chooseService") })
  serviceId!: string;

  @ApiProperty({ example: "2026-10-01" })
  @Matches(DATE, { message: t("appointment.form.chooseDate") })
  scheduledDate!: string;

  @ApiProperty({ example: "10:30" })
  @Matches(TIME, { message: t("appointment.form.chooseTime") })
  scheduledTime!: string;

  @ApiPropertyOptional()
  @IsString({ message: t("appointment.form.notesInvalid") })
  @MaxLength(2000, { message: t("appointment.form.notesTooLong", { max: 2000 }) })
  @IsOptional()
  notes?: string;

  /**
   * One of the salon's locations (multi-local), when the booking page asks
   * for one: every professional of the visit must work there. Left out, the
   * appointment is the professional's own location's.
   */
  @ApiPropertyOptional()
  @ValidateIf((o) => o.locationId !== undefined && o.locationId !== null && o.locationId !== "")
  @IsUUID(undefined, { message: t("appointment.form.locationInvalid") })
  locationId?: string;

  /** Ignored: the server decides the salon. Accepted so old clients validate. */
  @ApiPropertyOptional({ description: "Ignored" })
  @IsString({ message: t("appointment.form.salonInvalid") })
  @IsOptional()
  tenantId?: string;
}

/** POST /appointments: the public site, the widget, the client portal. */
export class OnlineBookingDto extends BookingSlotDto {
  /**
   * The page's id for this attempt, the same until the server answers. When
   * the answer was lost and she presses again, the booking it already made
   * comes back instead of a second one (bookOnline).
   */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  requestId?: string;

  /**
   * What she chooses to pay when the salon takes online payments: the señal
   * or the whole service. The salon's rules decide what is allowed; this
   * only picks between what they allow.
   */
  @ApiPropertyOptional({ enum: ['deposit', 'full'] })
  @IsOptional()
  @IsIn(['deposit', 'full'])
  payment?: 'deposit' | 'full';

  /**
   * Empty or absent means "any professional", which only the widget offers:
   * it then needs widgetInstanceId, which says which salon.
   */
  @ApiPropertyOptional()
  @ValidateIf((o) => o.professionalId !== undefined && o.professionalId !== "")
  @IsUUID(undefined, { message: t("appointment.form.chooseProfessional") })
  professionalId?: string;

  /** Who is booking. No clientId here: an anonymous caller cannot book as an existing client. */
  @ApiProperty({ type: OnlineClientInfoDto })
  @IsDefined({ message: t("appointment.form.contactMissing") })
  @ValidateNested({ message: t("appointment.form.contactInvalid") })
  @Type(() => OnlineClientInfoDto)
  clientInfo!: OnlineClientInfoDto;

  @ApiPropertyOptional({ enum: ["online", "widget"] })
  @IsIn(["online", "widget"], { message: t("appointment.form.sourceInvalid") })
  @IsOptional()
  source?: "online" | "widget";

  @ApiPropertyOptional()
  @IsUUID(undefined, { message: t("appointment.form.widgetInvalid") })
  @IsOptional()
  widgetInstanceId?: string;

  /**
   * She ticked "No quiero recibir promociones ni novedades del salón por
   * email": recorded as a refusal (ConsentService.recordBookingChoices).
   * Unticked or absent records nothing.
   */
  @ApiPropertyOptional()
  @IsBoolean({ message: t("appointment.form.marketingChoiceInvalid") })
  @IsOptional()
  refusesMarketingEmail?: boolean;

  /**
   * She ticked "Recibir los avisos de mi cita por WhatsApp" (shown only when
   * the salon has WhatsApp connected): her appointment notices go by
   * WhatsApp too, starting with this booking's confirmation.
   */
  @ApiPropertyOptional()
  @IsBoolean({ message: t("appointment.form.whatsappNoticesChoiceInvalid") })
  @IsOptional()
  wantsWhatsAppNotices?: boolean;

  /**
   * She ticked the optional "Quiero recibir promociones de <salón> por
   * WhatsApp" (shown only when the salon has WhatsApp connected and its plan
   * includes WhatsApp campaigns): recorded as her opt-in, with the text
   * shown. Unticked or absent records nothing; it is not a refusal.
   */
  @ApiPropertyOptional()
  @IsBoolean({ message: t("appointment.form.whatsappPromotionsChoiceInvalid") })
  @IsOptional()
  wantsWhatsAppPromotions?: boolean;

  /**
   * A trap for bots: a field the salon page and the widget hide from people
   * (off screen, not focusable, autocomplete off). Filled in, the booking is
   * dropped quietly (the caller gets an answer like a real one) and logged
   * (AppointmentsController.create, isHoneypotHit).
   */
  @ApiPropertyOptional({ description: "Leave empty" })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  website?: string;
}

/** Whether a booking filled in the hidden field no person sees. */
export function isHoneypotHit(dto: { website?: unknown }): boolean {
  return typeof dto?.website === "string" && dto.website.trim() !== "";
}

/** POST /appointments/staff: the dashboard. */
export class StaffBookingDto extends BookingSlotDto {
  /**
   * Required from an owner or manager. A professional books on their own
   * agenda: the server fills it in, and refuses a colleague's unless the salon
   * allows cross-booking.
   */
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  professionalId?: string;

  /** An existing client of the salon, or clientInfo to find or create one. */
  @ApiPropertyOptional()
  @ValidateIf((o) => !o.clientInfo)
  @IsUUID()
  clientId?: string;

  @ApiPropertyOptional({ type: BookingClientInfoDto })
  @ValidateNested()
  @Type(() => BookingClientInfoDto)
  @IsOptional()
  clientInfo?: BookingClientInfoDto;

  // Owner or admin only: the service ignores it for a professional.
  @ApiPropertyOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  commissionRate?: number;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  depositRequired?: boolean;

  @ApiPropertyOptional()
  @IsNumber()
  @IsOptional()
  depositAmount?: number;

  // Sent by the drawer; the server uses the service's own price and duration.
  @ApiPropertyOptional({ description: "Ignored" })
  @IsNumber()
  @IsOptional()
  price?: number;

  @ApiPropertyOptional({ description: "Ignored" })
  @IsNumber()
  @IsOptional()
  duration?: number;

  /**
   * A visit of several services, in order, created with the appointment in
   * one transaction. Each row's professional defaults to the appointment's;
   * the server times the rows from the start and each service's duration
   * (parallel rows start with the visit). It used to take a second request,
   * and when that one failed the appointment stayed half-made.
   */
  @ApiPropertyOptional({ type: [AppointmentServiceItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => AppointmentServiceItemDto)
  services?: AppointmentServiceItemDto[];

  /**
   * Book even though it is in the past or outside the professional's or the
   * salon's hours (a walk-in, a visit entered afterwards). Owner or manager
   * only, after the panel asked them to confirm; never past an overlap.
   */
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  allowOutsideHours?: boolean;
}
