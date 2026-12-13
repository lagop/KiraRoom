import { Transform, Type } from "class-transformer";
import { IsBoolean, IsInt, IsOptional, Max, Min } from "class-validator";
import { clientText as t } from "../../translations/client-texts";

/** `?page=&limit=&isActive=`: a bad value is a 400, never a 500. */
export class ListGiftCardsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: t("giftcard.form.pageInteger") })
  @Min(1, { message: t("giftcard.form.pageMin") })
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: t("giftcard.form.limitInteger") })
  @Min(1, { message: t("giftcard.form.limitMin") })
  @Max(100, { message: t("giftcard.form.limitMax") })
  limit?: number;

  @IsOptional()
  @Transform(({ value }) =>
    value === "true" || value === "1" || value === true
      ? true
      : value === "false" || value === "0" || value === false
        ? false
        : value,
  )
  @IsBoolean({ message: t("giftcard.form.isActiveBoolean") })
  isActive?: boolean;
}
