import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { NormalizeEmail } from '../email-normalize';
import { DroppedUnlessText } from '../../growth/signup-origin';
import { clientText as t } from '../../translations/client-texts';

export class RegisterDto {
  @ApiProperty({
    description: 'User email address (trimmed and lower-cased)',
    example: 'usuario@ejemplo.com',
  })
  @NormalizeEmail()
  @IsEmail({}, { message: t('auth.form.emailInvalid') })
  @MaxLength(254, { message: t('auth.form.emailTooLong') })
  email!: string;

  @ApiProperty({
    description: 'User password (8 to 128 characters)',
    example: 'password123',
  })
  @IsString({ message: t('auth.form.passwordMissing') })
  @MinLength(8, { message: t('auth.form.passwordTooShort') })
  @MaxLength(128, { message: t('auth.form.passwordTooLong') })
  password!: string;

  @ApiProperty({
    description: 'Salon or business name',
    example: 'Peluquería Bella Vista',
  })
  @IsString({ message: t('auth.form.salonNameMissing') })
  @IsNotEmpty({ message: t('auth.form.salonNameMissing') })
  @MaxLength(80, { message: t('auth.form.salonNameTooLong') })
  salonName!: string;

  @ApiProperty({
    description: "D4: the web address the owner chose (kiraroom.net/<slug>). Absent: made from the salon name.",
    example: "peluqueria-bella-vista",
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  slug?: string;

  @ApiProperty({
    description: 'Contact phone number (saved as the salon phone)',
    example: '+34 600 123 456',
  })
  @IsString({ message: t('auth.form.phoneMissing') })
  @IsNotEmpty({ message: t('auth.form.phoneMissing') })
  @MaxLength(30, { message: t('auth.form.phoneTooLong') })
  phone!: string;

  @ApiProperty({
    description: 'Business owner full name',
    example: 'María García',
  })
  @IsString({ message: t('auth.form.ownerNameMissing') })
  @IsNotEmpty({ message: t('auth.form.ownerNameMissing') })
  @MaxLength(80, { message: t('auth.form.ownerNameTooLong') })
  ownerName!: string;

  @ApiProperty({
    description: 'Ignored: a signup always creates the salon owner',
    example: 'owner',
    required: false,
  })
  @IsOptional()
  @IsString()
  role?: string;

  @ApiProperty({
    description: 'Panel language for the owner and the salon (es or en)',
    example: 'es',
    required: false,
  })
  @IsOptional()
  @IsIn(['es', 'en'], { message: t('auth.form.languageInvalid') })
  language?: string;

  @ApiProperty({
    description:
      "The sign-up browser's IANA time zone. Taken as the salon's when it is one of SALON_TIMEZONES; otherwise ignored.",
    example: 'Atlantic/Canary',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  /**
   * The Terms (with the art. 28 GDPR processing agreement in them) and the
   * Privacy Policy. The server used to take `false` as well; the acceptance
   * is now required and recorded (LegalAcceptance).
   */
  @ApiProperty({
    description: 'Accept the terms of service (incl. the art. 28 GDPR processing agreement) and the privacy policy',
    example: true,
  })
  @Equals(true, { message: t('auth.form.termsNotAccepted') })
  acceptTerms!: boolean;

  // Where the signup came from (growth/signup-origin.ts). Cleaned, never a
  // reason to refuse the signup: anything odd is dropped.
  @ApiProperty({ required: false, description: 'utm_source of the link she followed', example: 'instagram' })
  @DroppedUnlessText()
  @IsOptional()
  utmSource?: string;

  @ApiProperty({ required: false, description: 'utm_medium of the link' })
  @DroppedUnlessText()
  @IsOptional()
  utmMedium?: string;

  @ApiProperty({ required: false, description: 'utm_campaign of the link' })
  @DroppedUnlessText()
  @IsOptional()
  utmCampaign?: string;

  @ApiProperty({ required: false, description: 'Her answer to "¿Cómo nos conociste?"', example: 'instagram' })
  @DroppedUnlessText()
  @IsOptional()
  heardFrom?: string;

  @ApiProperty({ required: false, description: 'The code of the salon that recommends KiraRoom' })
  @DroppedUnlessText()
  @IsOptional()
  referralCode?: string;

  /** Cloudflare Turnstile response, when the captcha is configured. */
  @ApiProperty({ required: false, description: 'Cloudflare Turnstile token' })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  turnstileToken?: string;
}
