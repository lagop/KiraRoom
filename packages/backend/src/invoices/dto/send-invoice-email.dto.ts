import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsEmail, IsOptional, MaxLength } from "class-validator";
import { Transform } from "class-transformer";
import { clientText as t } from "../../translations/client-texts";

/**
 * Body of `POST /invoices/:id/email`. Without `to`, the invoice goes to its
 * client's email.
 */
export class SendInvoiceEmailDto {
  @ApiPropertyOptional({ description: "Address to send it to; left out, the client's email" })
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() || undefined : value))
  @IsEmail({}, { message: t("invoice.form.emailInvalid") })
  @MaxLength(254)
  to?: string;
}
