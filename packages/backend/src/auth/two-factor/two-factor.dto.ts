import { IsString, IsUUID, Length, MaxLength } from "class-validator";

/** A code from the authenticator app (6 digits) or a recovery code ("k7m2-9qxr"). */
export class TwoFactorCodeDto {
  @IsString()
  @Length(6, 20)
  code!: string;
}

export class TwoFactorSetupDto {
  @IsString()
  @MaxLength(200)
  password!: string;
}

/** The platform owner turning it off for someone locked out. */
export class TwoFactorResetDto {
  @IsUUID()
  userId!: string;

  /** How the person was identified, for the audit log. */
  @IsString()
  @Length(10, 500, { message: "Escribe el motivo (entre 10 y 500 caracteres)." })
  reason!: string;
}

export class TwoFactorVerifyDto extends TwoFactorCodeDto {
  /** The token login answered with instead of a session. */
  @IsString()
  @MaxLength(2000)
  challenge!: string;
}

export class TwoFactorDisableDto extends TwoFactorCodeDto {
  @IsString()
  @MaxLength(200)
  password!: string;
}
