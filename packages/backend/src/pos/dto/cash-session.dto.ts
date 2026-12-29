import { Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { clientText as t } from "../../translations/client-texts";

/** Cents: what a salon's drawer could hold, generously (100.000 €). */
const MAX_DRAWER_CENTS = 10_000_000;

/** POST /pos/cash-sessions/open: the float the drawer starts with. */
export class OpenCashSessionDto {
  @Type(() => Number)
  @IsInt({ message: t("pos.form.openingFloatInteger") })
  @Min(0, { message: t("pos.form.openingFloatMin") })
  @Max(MAX_DRAWER_CENTS, { message: t("pos.form.openingFloatInvalid") })
  openingFloatCents!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

/** POST /pos/cash-sessions/:id/close: the cash counted in the drawer. */
export class CloseCashSessionDto {
  @Type(() => Number)
  @IsInt({ message: t("pos.form.countedCashInteger") })
  @Min(0, { message: t("pos.form.countedCashMin") })
  @Max(MAX_DRAWER_CENTS, { message: t("pos.form.countedCashInvalid") })
  countedCashCents!: number;

  /** Optional count by coin and note: { "5000": 2 } is two 50 € notes. Checked by the service. */
  @IsOptional()
  @IsObject()
  breakdown?: Record<string, number>;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

/** POST /pos/cash-sessions/:id/corrections: what was really in the drawer at a close counted wrong (owner). */
export class CashCorrectionDto {
  @Type(() => Number)
  @IsInt({ message: t("pos.form.countedCashInteger") })
  @Min(0, { message: t("pos.form.countedCashMin") })
  @Max(MAX_DRAWER_CENTS, { message: t("pos.form.countedCashInvalid") })
  countedCashCents!: number;

  @IsString({ message: t("pos.form.correctionNoteRequired") })
  @IsNotEmpty({ message: t("pos.form.correctionNoteRequired") })
  @MaxLength(500)
  note!: string;
}

export const CASH_MOVEMENT_TYPES = ["in", "out"] as const;

/** POST /pos/cash-sessions/:id/movements: money put into or taken out of the drawer. */
export class CashMovementDto {
  @IsIn(CASH_MOVEMENT_TYPES, { message: t("pos.form.movementType") })
  type!: (typeof CASH_MOVEMENT_TYPES)[number];

  @Type(() => Number)
  @IsInt({ message: t("pos.form.movementAmountInteger") })
  @Min(1, { message: t("pos.form.movementAmountPositive") })
  @Max(MAX_DRAWER_CENTS, { message: t("pos.form.movementAmountInvalid") })
  amountCents!: number;

  @IsString({ message: t("pos.form.movementReasonRequired") })
  @IsNotEmpty({ message: t("pos.form.movementReasonRequired") })
  @MaxLength(300)
  reason!: string;
}

/** GET /pos/cash-sessions: the history (owner and managers). */
export class CashSessionListQueryDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: t("pos.form.dateInvalid") })
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: t("pos.form.dateInvalid") })
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
