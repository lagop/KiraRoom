import { ApiProperty } from "@nestjs/swagger";
import { IsInt, Max, Min } from "class-validator";

export class UpdateAiSpendLimitDto {
  @ApiProperty({ description: "The monthly spend limit set in Anthropic's console, in whole US dollars." })
  @IsInt({ message: "Escribe el límite en dólares, sin decimales." })
  @Min(1, { message: "El límite tiene que ser de al menos 1 $." })
  @Max(1_000_000, { message: "Ese límite es demasiado alto." })
  monthlyLimitUsd!: number;
}
