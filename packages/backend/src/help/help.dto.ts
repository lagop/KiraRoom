import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { PageContextSchema, type PageContext } from '@kira/shared';
import { clientText as t } from '../translations/client-texts';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class SupportChatMessageDto {
  @IsIn(['user', 'assistant'])
  role!: 'user' | 'assistant';

  @IsString() @IsNotEmpty() @MaxLength(2000)
  content!: string;
}

export class SupportChatDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => SupportChatMessageDto)
  messages!: SupportChatMessageDto[];

  /** The screen the question was asked from (checked by parsePageContext). */
  @IsOptional() @IsObject()
  pageContext?: Record<string, unknown>;
}

/**
 * The panel screen a question came from, checked: a panel path, a short
 * screen name and record ids, nothing else. A hint for the model only.
 */
export function parsePageContext(input: unknown): PageContext | undefined {
  if (input === undefined || input === null) return undefined;
  const parsed = PageContextSchema.safeParse(input);
  if (!parsed.success) throw new BadRequestException(t('help.error.pageInvalid'));
  return parsed.data;
}

export class SupportCaseDto {
  @IsString() @IsNotEmpty() @MaxLength(120)
  subject!: string;

  @IsString() @IsNotEmpty() @MaxLength(1500)
  summary!: string;

  @IsIn(['error', 'cobros', 'facturas', 'cuenta', 'datos', 'otro'])
  category!: 'error' | 'cobros' | 'facturas' | 'cuenta' | 'datos' | 'otro';

  @IsOptional() @IsArray() @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => SupportChatMessageDto)
  messages?: SupportChatMessageDto[];

  @IsOptional() @IsString() @MaxLength(500)
  currentUrl?: string;
}
