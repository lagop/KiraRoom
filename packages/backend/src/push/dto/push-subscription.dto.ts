import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from "class-validator";
import { MAX_ENDPOINT_LENGTH } from "../push-endpoint";
import { PUSH_EVENTS, PushEvent } from "../push-message";

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

/** The device, as the browser's PushSubscription names it. */
export class PushEndpointDto {
  @IsString() @IsNotEmpty() @MaxLength(MAX_ENDPOINT_LENGTH)
  endpoint!: string;
}

export class PushKeysDto {
  /** The browser's public key (P-256, base64url, 65 bytes = 87 characters). */
  @IsString() @IsNotEmpty() @MaxLength(200) @Matches(BASE64URL)
  p256dh!: string;

  /** The browser's auth secret (16 bytes, base64url). */
  @IsString() @IsNotEmpty() @MaxLength(100) @Matches(BASE64URL)
  auth!: string;
}

/** Turn notices on for this device, or change its choices. */
export class PushSubscribeDto extends PushEndpointDto {
  @ValidateNested() @Type(() => PushKeysDto)
  keys!: PushKeysDto;

  @IsOptional() @IsString() @MaxLength(80)
  deviceLabel?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(PUSH_EVENTS.length) @IsIn([...PUSH_EVENTS], { each: true })
  events?: PushEvent[];

  /** Owner/admin: the whole salon's appointments. Ignored for anyone else. */
  @IsOptional() @IsBoolean()
  salonWide?: boolean;

  /** "Mostrar el nombre de la clienta y el servicio en los avisos". */
  @IsOptional() @IsBoolean()
  showDetails?: boolean;
}
