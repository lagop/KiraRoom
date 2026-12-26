import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";

/** The fields that come with a recording (multipart: everything is text). */
export class VoiceOrderDto {
  @IsOptional()
  @IsIn(["tap", "wake"])
  source?: "tap" | "wake";

  /** "true": it only counts if it starts with «Oye Kira». */
  @IsOptional()
  @IsIn(["true", "false"])
  phrase?: "true" | "false";
}

export class CreateVoiceKeyDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  name?: string;
}

export class SiriOrderDto {
  /** What Siri wrote down; the service cuts what is too long. */
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  text?: string;
}
