import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { NormalizeEmail } from "../email-normalize";
import { clientText as t } from "../../translations/client-texts";

export class ForgotPasswordDto {
  @NormalizeEmail()
  @IsEmail({}, { message: t("auth.form.emailInvalid") })
  @MaxLength(254, { message: t("auth.form.emailTooLong") })
  email!: string;

  /** A client resetting from a salon's site: only that salon's account. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  tenantSlug?: string;

  /** Cloudflare Turnstile response, when the captcha is configured. */
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  turnstileToken?: string;
}

export class ResetPasswordDto {
  @IsString({ message: t("auth.error.resetLinkInvalid") })
  @MinLength(32, { message: t("auth.error.resetLinkInvalid") })
  @MaxLength(128, { message: t("auth.error.resetLinkInvalid") })
  token!: string;

  @IsString({ message: t("auth.form.passwordMissing") })
  @MinLength(8, { message: t("auth.form.passwordTooShort") })
  @MaxLength(128, { message: t("auth.form.passwordTooLong") })
  password!: string;
}

/** PATCH /auth/password: a panel user changing their own password. */
export class ChangeOwnPasswordDto {
  @IsString()
  @MinLength(1, { message: t("auth.form.currentPasswordMissing") })
  @MaxLength(200)
  currentPassword!: string;

  /** Same floor as registration, sign-in and a reset. */
  @IsString()
  @MinLength(8, { message: t("auth.form.newPasswordTooShort") })
  @MaxLength(128, { message: t("auth.form.newPasswordTooLong") })
  newPassword!: string;
}
