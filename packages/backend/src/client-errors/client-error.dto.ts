import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";
import { CLIENT_ERROR_KINDS, ClientErrorKind } from "./client-error";

/** Longer than what is kept (cleanReport), so an honest browser is not refused for a long stack. */
export class ClientErrorDto {
  @IsIn(CLIENT_ERROR_KINDS as unknown as string[])
  kind!: ClientErrorKind;

  @IsString()
  @MaxLength(2000)
  message!: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  stack?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  path?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  digest?: string;
}
