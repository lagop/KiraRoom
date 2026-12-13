import { Equals } from "class-validator";
import { clientText as t } from "../../translations/client-texts";

/** "He leído y acepto los términos actualizados": the box must be ticked. */
export class AcceptTermsDto {
  @Equals(true, { message: t("auth.form.updatedTermsNotAccepted") })
  accept!: boolean;
}
