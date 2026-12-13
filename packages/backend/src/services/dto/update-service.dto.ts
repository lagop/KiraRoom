import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsString,
  IsNumber,
  IsBoolean,
  IsOptional,
  IsNotEmpty,
  IsEnum,
  IsIn,
  IsInt,
  Min,
  Max,
  ValidateIf,
} from 'class-validator';
import { ServiceCategory } from '@prisma/client';
import { SERVICE_CURRENCIES, SERVICE_LIMITS as L, numberFromText, trimmed } from './service-fields';
import { clientText as t } from "../../translations/client-texts";

/**
 * Left out, a field is not changed. Sent, it must be valid -- null too:
 * `@IsOptional()` lets null through, and a null into a NOT NULL column
 * (name, price, duration...) came back from Postgres as a 500. Nullable
 * columns (description, deposit amount and percentage) keep IsOptional, so
 * null still clears them.
 */
const IfSent = () => ValidateIf((_o: unknown, value: unknown) => value !== undefined);

/** The same limits as CreateServiceDto (service-fields.ts). */
export class UpdateServiceDto {
  @ApiProperty({ description: 'Service name', required: false })
  @Transform(trimmed)
  @IfSent()
  @IsString({ message: t("service.form.nameInvalid") })
  @IsNotEmpty({ message: t("service.form.nameRequired") })
  name?: string;

  @ApiProperty({ description: 'Service description', required: false })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiProperty({ description: 'Service category', enum: ServiceCategory, required: false })
  @IfSent()
  @IsEnum(ServiceCategory, {
    message: `category must be one of: ${Object.values(ServiceCategory).join(", ")}`,
  })
  category?: ServiceCategory;

  @ApiProperty({ description: 'Service duration in minutes', required: false })
  @Transform(numberFromText)
  @IfSent()
  @IsInt({ message: t("service.form.durationInteger") })
  @Min(L.durationMin, { message: t("service.form.durationMin", { minutes: L.durationMin }) })
  @Max(L.durationMax, { message: t("service.form.durationMax", { minutes: L.durationMax }) })
  duration?: number;

  @ApiProperty({ description: 'Service price', required: false })
  @Transform(numberFromText)
  @IfSent()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: t("service.form.priceDecimals") })
  @Min(0, { message: t("service.form.priceNegative") })
  @Max(L.priceMax, { message: t("service.form.priceMax", { amount: L.priceMax }) })
  price?: number;

  @ApiProperty({ description: 'Service currency', required: false, enum: SERVICE_CURRENCIES })
  @IfSent()
  @IsIn(SERVICE_CURRENCIES, { message: t("service.form.currencies", { currencies: SERVICE_CURRENCIES.join(', ') }) })
  currency?: string;

  @ApiProperty({ description: 'Is service active', required: false })
  @IfSent()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({ description: 'Requires approval', required: false })
  @IfSent()
  @IsBoolean()
  requiresApproval?: boolean;

  @ApiProperty({ description: 'Max advance booking days', required: false })
  @Transform(numberFromText)
  @IfSent()
  @IsInt({ message: t("service.form.maxAdvanceInteger") })
  @Min(1, { message: t("service.form.maxAdvanceMin") })
  @Max(L.maxAdvanceDaysMax, { message: t("service.form.maxAdvanceMax", { days: L.maxAdvanceDaysMax }) })
  maxAdvanceBooking?: number;

  @ApiProperty({ description: 'Min advance booking hours', required: false })
  @Transform(numberFromText)
  @IfSent()
  @IsInt({ message: t("service.form.minAdvanceInteger") })
  @Min(0, { message: t("service.form.minAdvanceNegative") })
  @Max(L.minAdvanceHoursMax, { message: t("service.form.minAdvanceMax", { hours: L.minAdvanceHoursMax }) })
  minAdvanceBooking?: number;

  @ApiProperty({ description: 'Cleanup time after each appointment, in minutes (blocks the agenda; 0 = none)', required: false })
  @Transform(numberFromText)
  @IfSent()
  @IsInt({ message: t("service.form.bufferInteger") })
  @Min(0, { message: t("service.form.bufferNegative") })
  @Max(L.bufferMax, { message: t("service.form.bufferMax", { minutes: L.bufferMax }) })
  bufferTime?: number;

  @ApiProperty({ description: 'Is online bookable', required: false })
  @IfSent()
  @IsBoolean()
  isOnlineBookable?: boolean;

  @ApiProperty({ description: 'Is mobile service', required: false })
  @IfSent()
  @IsBoolean()
  isMobile?: boolean;

  @ApiProperty({ description: 'Requires deposit payment', required: false })
  @IfSent()
  @IsBoolean()
  depositRequired?: boolean;

  @ApiProperty({ description: 'Deposit amount (fixed)', required: false })
  @Transform(numberFromText)
  @IsNumber({}, { message: t("service.form.depositAmountInvalid") })
  @Min(0, { message: t("service.form.depositAmountNegative") })
  @IsOptional()
  depositAmount?: number;

  @ApiProperty({ description: 'The client may pay the whole service in advance when she books', required: false })
  @IfSent()
  @IsBoolean()
  allowPrepay?: boolean;

  @ApiProperty({ description: 'Deposit percentage (of total price)', required: false })
  @Transform(numberFromText)
  @IsNumber({}, { message: t("service.form.depositPercentInvalid") })
  @Min(0, { message: t("service.form.depositPercentNegative") })
  @Max(100, { message: t("service.form.depositPercentMax") })
  @IsOptional()
  depositPercentage?: number;
}
