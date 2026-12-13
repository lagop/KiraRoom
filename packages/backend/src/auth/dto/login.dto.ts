import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { NormalizeEmail } from '../email-normalize';
import { clientText as t } from '../../translations/client-texts';

export class LoginDto {
  @ApiProperty({ description: 'Email address (trimmed and lower-cased)', example: 'owner@example.com' })
  @NormalizeEmail()
  @IsEmail({}, { message: t('auth.form.emailInvalid') })
  @MaxLength(254, { message: t('auth.form.emailTooLong') })
  email: string;

  @ApiProperty({ description: 'Password', example: 'securePassword123' })
  @IsString({ message: t('auth.form.signInPasswordMissing') })
  @MinLength(8, { message: t('auth.error.invalidCredentials') })
  @MaxLength(200, { message: t('auth.error.invalidCredentials') })
  password: string;

  /**
   * The salon whose site the client is signing in on. A client's email is
   * unique per salon, not globally, so without this a client of two salons
   * was signed into whichever row the database returned first -- possibly
   * the other salon, on this salon's site.
   */
  @ApiProperty({ required: false, description: 'Salon slug (client sign-in on a salon site)' })
  @IsOptional()
  @IsString()
  tenantSlug?: string;

  /** Cloudflare Turnstile response: asked for after 3 failed sign-ins. */
  @ApiProperty({ required: false, description: 'Cloudflare Turnstile token (after repeated failures)' })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  turnstileToken?: string;

  /**
   * Signed in from the installed app (the panel runs in display-mode:
   * standalone): the session lasts JWT_APP_REFRESH_EXPIRES_IN (60 days),
   * renewed on each use, instead of a browser's 7 days.
   */
  @ApiProperty({ required: false, description: 'Sign-in from the installed app (long session)' })
  @IsOptional()
  @IsBoolean()
  app?: boolean;
}
