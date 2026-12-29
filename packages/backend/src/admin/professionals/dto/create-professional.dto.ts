import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsEmail, IsOptional, IsDateString, IsArray, IsNumber, IsBoolean, IsUUID, Min, Max, ArrayMaxSize, ValidateIf, IsIn } from 'class-validator';
import { IsWorkingHours } from '../../../professionals/working-hours-input';

export class CreateProfessionalDto {
  /**
   * Ignored: AdminProfessionalsController sets it from the caller's token.
   * Optional so a body without it validates -- the dashboard no longer sends
   * one, and required here it made every create a 400.
   */
  @ApiProperty({ description: 'Ignored; the tenant comes from the token', required: false })
  @IsString()
  @IsOptional()
  tenantId?: string;

  @ApiProperty({ description: 'First name', example: 'John' })
  @IsString()
  firstName: string;

  /** Optional: left out or blank is stored as "" (the onboarding wizard's "Apellidos (opcional)"). */
  @ApiProperty({ description: 'Last name (optional; stored as "" when left out)', example: 'Doe', required: false })
  @IsString({ message: 'Los apellidos no son válidos.' })
  @IsOptional()
  lastName?: string;

  /** Optional: left out, the record gets a stand-in address nobody is written to (placeholder-email.ts). */
  @ApiProperty({ description: 'Email address (optional)', example: 'john.doe@example.com', required: false })
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiProperty({ description: 'Phone number', example: '+1234567890' })
  @IsString()
  @IsOptional()
  phone?: string;

  @ApiProperty({ description: 'Profile image URL', example: 'https://example.com/profile-image.jpg' })
  @IsString()
  @IsOptional()
  profileImage?: string;

  @ApiProperty({ description: 'Professional bio', example: 'Experienced hair stylist with 10+ years' })
  @IsString()
  @IsOptional()
  bio?: string;

  @ApiProperty({ description: 'Specialties', type: [String], example: ['haircut', 'coloring'] })
  @IsArray()
  @IsOptional()
  specialties?: string[];

  @ApiProperty({ description: 'Portfolio images', type: [String], example: ['https://example.com/portfolio1.jpg'] })
  @IsArray()
  @IsOptional()
  portfolioImages?: string[];

  @ApiProperty({ description: 'Years of experience', example: 5 })
  @IsNumber()
  @IsOptional()
  yearsExperience?: number;

  @ApiProperty({ description: 'Languages spoken', type: [String], example: ['English', 'Spanish'] })
  @IsArray()
  @IsOptional()
  languages?: string[];

  @ApiProperty({ description: 'Certifications', type: [String], example: ['Certified Colorist'] })
  @IsArray()
  @IsOptional()
  certifications?: string[];

  @ApiProperty({ description: 'Position', example: 'Senior Stylist' })
  @IsString()
  @IsOptional()
  position?: string;

  /**
   * "Mostrar en la web" (public-site/public-professional.ts): her full name,
   * her first name and initial (the default), or not at all (still bookable,
   * as "Profesional"). The salon needs her consent to show more.
   */
  @ApiProperty({ description: 'How the public page and widget name her: full, initial (default) or hidden', required: false, enum: ['full', 'initial', 'hidden'] })
  @IsIn(['full', 'initial', 'hidden'], { message: 'Elige cómo se muestra en la web: nombre completo, nombre e inicial o no mostrar.' })
  @IsOptional()
  webNameDisplay?: 'full' | 'initial' | 'hidden';

  @ApiProperty({ description: '"Mostrar foto": her photo and portfolio on the public page and widget (default off)', required: false })
  @IsBoolean()
  @IsOptional()
  webShowPhoto?: boolean;

  @ApiProperty({ description: 'Commission rate, a percent (0-100)', example: 40 })
  @IsNumber({}, { message: 'La comisión debe ser un número.' })
  @Min(0, { message: 'La comisión va de 0 a 100 (%).' })
  @Max(100, { message: 'La comisión va de 0 a 100 (%).' })
  @IsOptional()
  commissionRate?: number | null;

  @ApiProperty({ description: '"Comisión de productos": percent of the products sold at the till (0-100); null: the salon default', example: 40 })
  @IsNumber({}, { message: 'La comisión de productos debe ser un número.' })
  @Min(0, { message: 'La comisión de productos va de 0 a 100 (%).' })
  @Max(100, { message: 'La comisión de productos va de 0 a 100 (%).' })
  @IsOptional()
  productCommissionRate?: number | null;

  @ApiProperty({
    description:
      'Of the services sent, those nobody was ticked for (done by the whole team): true, the default, keeps the rest of the team on them; false leaves them to this professional only',
    required: false,
  })
  @IsBoolean()
  @IsOptional()
  othersKeepServices?: boolean;

  @ApiProperty({ description: 'Hire date', example: '2020-01-01' })
  @IsDateString({}, { message: 'La fecha de alta no es válida.' })
  @IsOptional()
  hireDate?: string;

  @ApiProperty({
    description: 'Weekly schedule: one entry per shift, several per day for a split shift (max 21). Owners and admins only.',
    required: false,
    example: [
      { day: 'monday', openTime: '10:00', closeTime: '14:00' },
      { day: 'monday', openTime: '17:00', closeTime: '20:00' },
    ],
  })
  @IsOptional()
  @IsWorkingHours()
  workingHours?: Array<{ day: string; openTime: string; closeTime: string }>;

  @ApiProperty({ description: 'Availability schedule', type: 'object', example: {} })
  @IsOptional()
  availability?: any;

  @ApiProperty({ description: 'Professional settings', type: 'object', example: {} })
  @IsOptional()
  settings?: any;

  @ApiProperty({ description: 'Professional statistics', type: 'object', example: {} })
  @IsOptional()
  stats?: any;

  @ApiProperty({ description: 'Associated service IDs', type: [String], example: ['service-uuid-1', 'service-uuid-2'] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  serviceIds?: string[];

  /**
   * The salon's locations the professional works at (plan with multi-local).
   * Left out: not touched. An empty list: none. Their hours are the same at
   * every one of them (professional-locations.ts).
   */
  @ApiProperty({ description: 'Locations the professional works at', type: [String], required: false })
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID(undefined, { each: true, message: 'Alguno de los locales elegidos no es válido.' })
  @IsOptional()
  locationIds?: string[];

  /** Which of locationIds is their main one; the first when left out. */
  @ApiProperty({ description: 'Main location (one of locationIds)', required: false })
  @ValidateIf((o) => o.primaryLocationId !== undefined && o.primaryLocationId !== null && o.primaryLocationId !== '')
  @IsUUID(undefined, { message: 'El local principal no es válido.' })
  primaryLocationId?: string | null;
}
