import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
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
