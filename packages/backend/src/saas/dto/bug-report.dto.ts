import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength } from "class-validator";
import { BugReportStatus } from "@prisma/client";

export class UpdateBugReportDto {
  @IsEnum(BugReportStatus)
  status!: BugReportStatus;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  resolution?: string;

  /** Emailed to whoever sent it; the resolution above stays internal. */
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  reply?: string;

  /** Email them the new status even without a reply ("ya está resuelto"). */
  @IsOptional()
  @IsBoolean()
  notifyReporter?: boolean;
}

export class ListBugReportsQueryDto {
  @IsOptional()
  @IsEnum(BugReportStatus)
  status?: BugReportStatus;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsString()
  search?: string;
}