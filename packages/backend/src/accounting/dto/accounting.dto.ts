import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsOptional, IsString, Length, Matches } from "class-validator";
import { clientText as t } from "../../translations/client-texts";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export class UpdateAccountingSettingsDto {
  @ApiPropertyOptional({ description: "Send each invoice to Holded as soon as it is issued" })
  @IsOptional()
  @IsBoolean()
  syncOnIssue?: boolean;
}

export class ConnectHoldedDto {
  @ApiProperty({ description: "API key generated in Holded > Ajustes > API" })
  @IsString()
  @Length(10, 300)
  @Matches(/^\S+$/, { message: t("accounting.form.apiKeyNoSpaces") })
  apiKey!: string;
}

export class SyncInvoiceDto {
  @ApiProperty()
  @IsString()
  invoiceId!: string;
}

export class PushPendingDto {
  @ApiPropertyOptional({ description: "YYYY-MM-DD: also send invoices issued since this day" })
  @IsOptional()
  @Matches(ISO_DAY, { message: t("accounting.form.fromFormat") })
  from?: string;
}

export class InvoiceBookQueryDto {
  @ApiProperty({ example: "2026-07-01" })
  @Matches(ISO_DAY, { message: t("accounting.form.fromFormat") })
  from!: string;

  @ApiProperty({ example: "2026-09-30" })
  @Matches(ISO_DAY, { message: t("accounting.form.toFormat") })
  to!: string;

  @ApiPropertyOptional({ enum: ["csv", "xlsx"], default: "xlsx" })
  @IsOptional()
  @IsIn(["csv", "xlsx"])
  format?: "csv" | "xlsx";
}
