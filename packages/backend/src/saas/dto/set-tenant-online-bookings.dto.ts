import { ApiProperty } from "@nestjs/swagger";
import { IsInt, Max, Min, ValidateIf } from "class-validator";

export const ONLINE_BOOKINGS_PER_DAY_MIN = 10;
export const ONLINE_BOOKINGS_PER_DAY_MAX = 5000;
const MESSAGE = `El límite tiene que ser un número entero entre ${ONLINE_BOOKINGS_PER_DAY_MIN} y ${ONLINE_BOOKINGS_PER_DAY_MAX}.`;

export class SetTenantOnlineBookingsDto {
  @ApiProperty({ description: "Online bookings the salon takes in 24 hours; null for the automatic limit", nullable: true, type: Number })
  @ValidateIf((_o, value) => value !== null)
  @IsInt({ message: MESSAGE })
  @Min(ONLINE_BOOKINGS_PER_DAY_MIN, { message: MESSAGE })
  @Max(ONLINE_BOOKINGS_PER_DAY_MAX, { message: MESSAGE })
  perDay!: number | null;
}
