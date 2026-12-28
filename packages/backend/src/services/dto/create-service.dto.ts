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
  IsArray,
  IsUUID,
  ArrayMaxSize,
  Min,
  Max,
} from 'class-validator';
import { ServiceCategory } from '@prisma/client';
import { SERVICE_CURRENCIES, SERVICE_LIMITS as L, numberFromText, trimmed } from './service-fields';
import { clientText as t } from "../../translations/client-texts";

/**
 * No `tenantId` here on purpose: the tenant comes from the caller's token.
 * The dashboard used to send placeholders ('demo-tenant', 'default-tenant',
 * '1'), which the tenant scope rejected with a 403 -- so every screen but the
 * onboarding wizard failed to create a service. The global ValidationPipe
 * whitelists, so an old client still sending the field has it stripped.
 *
 * Limits: see service-fields.ts.
 */
export class CreateServiceDto {
  @ApiProperty({ description: 'Service name' })
  @Transform(trimmed)
  @IsString({ message: t("service.form.nameInvalid") })
  @IsNotEmpty({ message: t("service.form.nameRequired") })
  name: string;

  @ApiProperty({ description: 'Service description', required: false })
  @IsString()
  @IsOptional()
  description?: string;

  // One of the database's categories: anything else used to reach Postgres
  // and come back as a 500 instead of a 400 saying what is allowed.
  @ApiProperty({ description: 'Service category', enum: ServiceCategory })
  @IsEnum(ServiceCategory, {
    message: `category must be one of: ${Object.values(ServiceCategory).join(", ")}`,
  })
  category: ServiceCategory;

  @ApiProperty({ description: 'Service duration in minutes' })
  @Transform(numberFromText)
  @IsInt({ message: t("service.form.durationInteger") })
  @Min(L.durationMin, { message: t("service.form.durationMin", { minutes: L.durationMin }) })
  @Max(L.durationMax, { message: t("service.form.durationMax", { minutes: L.durationMax }) })
  duration: number;

  @ApiProperty({ description: 'Service price' })
  @Transform(numberFromText)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: t("service.form.priceDecimals") })
  @Min(0, { message: t("service.form.priceNegative") })
  @Max(L.priceMax, { message: t("service.form.priceMax", { amount: L.priceMax }) })
  price: number;

  @ApiProperty({ description: 'Service currency', required: false, enum: SERVICE_CURRENCIES })
  @IsIn(SERVICE_CURRENCIES, { message: t("service.form.currencies", { currencies: SERVICE_CURRENCIES.join(', ') }) })
  @IsOptional()
  currency?: string;

  @ApiProperty({ description: 'Is service active', required: false })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @ApiProperty({ description: 'Requires approval', required: false })
  @IsBoolean()
  @IsOptional()
  requiresApproval?: boolean;

  @ApiProperty({ description: 'Max advance booking days', required: false })
  @Transform(numberFromText)
  @IsInt({ message: t("service.form.maxAdvanceInteger") })
  @Min(1, { message: t("service.form.maxAdvanceMin") })
  @Max(L.maxAdvanceDaysMax, { message: t("service.form.maxAdvanceMax", { days: L.maxAdvanceDaysMax }) })
  @IsOptional()
  maxAdvanceBooking?: number;

  @ApiProperty({ description: 'Min advance booking hours', required: false })
  @Transform(numberFromText)
  @IsInt({ message: t("service.form.minAdvanceInteger") })
  @Min(0, { message: t("service.form.minAdvanceNegative") })
  @Max(L.minAdvanceHoursMax, { message: t("service.form.minAdvanceMax", { hours: L.minAdvanceHoursMax }) })
  @IsOptional()
  minAdvanceBooking?: number;

  @ApiProperty({ description: 'Cleanup time after each appointment, in minutes (blocks the agenda; 0 = none)', required: false })
  @Transform(numberFromText)
  @IsInt({ message: t("service.form.bufferInteger") })
  @Min(0, { message: t("service.form.bufferNegative") })
  @Max(L.bufferMax, { message: t("service.form.bufferMax", { minutes: L.bufferMax }) })
  @IsOptional()
  bufferTime?: number;

  @ApiProperty({ description: 'Is online bookable', required: false })
  @IsBoolean()
  @IsOptional()
  isOnlineBookable?: boolean;

  @ApiProperty({ description: 'Is mobile service', required: false })
  @IsBoolean()
  @IsOptional()
  isMobile?: boolean;

  @ApiProperty({ description: 'Requires deposit payment', required: false })
  @IsBoolean()
  @IsOptional()
  depositRequired?: boolean;

  @ApiProperty({ description: 'Deposit amount (fixed)', required: false })
  @Transform(numberFromText)
  @IsNumber({}, { message: t("service.form.depositAmountInvalid") })
  @Min(0, { message: t("service.form.depositAmountNegative") })
  @IsOptional()
  depositAmount?: number;

  @ApiProperty({ description: 'The client may pay the whole service in advance when she books', required: false })
  @IsBoolean()
  @IsOptional()
  allowPrepay?: boolean;

  @ApiProperty({ description: 'Deposit percentage (of total price)', required: false })
  @Transform(numberFromText)
  @IsNumber({}, { message: t("service.form.depositPercentInvalid") })
  @Min(0, { message: t("service.form.depositPercentNegative") })
  @Max(100, { message: t("service.form.depositPercentMax") })
  @IsOptional()
  depositPercentage?: number;

  /** Who does it. Only when it is created: afterwards it is set on each professional's page. */
  @ApiProperty({ description: 'Professionals who perform it', required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true, message: t("service.form.professionalInvalid") })
  professionalIds?: string[];
}
