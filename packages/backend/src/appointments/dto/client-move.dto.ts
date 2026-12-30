import { IsBoolean, IsOptional, Matches } from "class-validator";

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The day whose times the "Cambiar de día" page asks for. */
export class ClientMoveSlotsDto {
  @Matches(DAY)
  date!: string;
}

/** Where the client moves her appointment from her link. */
export class ClientMoveDto {
  @Matches(DAY)
  date!: string;

  @Matches(TIME)
  time!: string;

  /** The time she picked is with somebody else of the team, and she was told. */
  @IsOptional()
  @IsBoolean()
  otherProfessional?: boolean;
}

/** A time she may move it to. */
export interface ClientMoveSlot {
  time: string;
  /** With somebody else of the team: her professional is not free then. */
  other: boolean;
  /** Whether she could still cancel it online once moved there. */
  cancellable: boolean;
}
