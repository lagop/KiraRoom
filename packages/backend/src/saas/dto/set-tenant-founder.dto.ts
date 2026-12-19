import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean } from "class-validator";

export class SetTenantFounderDto {
  @ApiProperty({ description: "true to give the salon the founder price of Pro" })
  @IsBoolean()
  founder!: boolean;
}
