import type { TaxRegime } from "@kira/shared";
import { clientText as t } from "../../../translations/client-texts";

/**
 * What a 0 % line of a salon's invoices is for the AEAT, chosen in Ajustes
 * fiscales (fiscalSettings.zeroRateTreatment) when Verifactu is activated.
 *
 *   S1      subject at 0 %
 *   E1-E6   exempt (OperacionExentaType)
 *   E7, E8  exempt, only under IGIC (validations document v1.2.2, 15.5 and
 *           5.2.2): E7 is the small-business scheme (REPEP), E8 any other
 *           exemption of the IGIC law
 *   N1, N2  not subject (CalificacionOperacionType)
 *   none    the salon does not use the 0 %: such a line is unexpected, and
 *           goes as ZERO_RATE_FALLBACK, flagged for the salon to review
 *
 * Lines at any other rate are always S1. Which one applies is the salon's
 * and its adviser's call: the panel explains the options, it never picks one.
 */
export const OPERATION_CODES = ["S1", "E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8", "N1", "N2"] as const;
export type OperationCode = (typeof OPERATION_CODES)[number];

export const ZERO_RATE_TREATMENTS = ["none", ...OPERATION_CODES] as const;
export type ZeroRateTreatment = (typeof ZERO_RATE_TREATMENTS)[number];

/** Codes the AEAT only takes with Impuesto = 03 (IGIC). */
const IGIC_ONLY: readonly string[] = ["E7", "E8"];

export function zeroRateFitsRegime(treatment: ZeroRateTreatment, regime: TaxRegime): boolean {
  return regime === "igic" || !IGIC_ONLY.includes(treatment);
}

/**
 * A 0 % line the salon said it does not have. It never stops a sale or a
 * refund (either would roll back the whole operation at the till): S1 says
 * what the invoice says, a tax at 0 %, and claims no exemption nobody chose.
 */
export const ZERO_RATE_FALLBACK: OperationCode = "S1";

/** Whether the salon has said what its 0 % lines are. */
export function zeroRateIsChosen(treatment: ZeroRateTreatment | null): treatment is OperationCode {
  return treatment !== null && treatment !== "none";
}

/** The salon's choice, or null while it has not made one. */
export function zeroRateTreatmentOf(settings: unknown): ZeroRateTreatment | null {
  const value = (settings as { zeroRateTreatment?: unknown } | null | undefined)?.zeroRateTreatment;
  return (ZERO_RATE_TREATMENTS as readonly unknown[]).includes(value) ? (value as ZeroRateTreatment) : null;
}

/**
 * What an invoice with a 0 % line prints about its exemption (RD 1619/2012
 * art. 6.1.j), or null when the salon has not said its 0 % is an exemption.
 *
 * Under the Canary small-business scheme the wording is the law's own:
 * "La factura deberá contener la expresión «exención franquicia fiscal»"
 * (DLeg. 1/2025 art. 91.d, as amended by Ley 9/2025).
 *
 * Kept on the invoice when it is issued: a later change of the setting must
 * not rewrite an invoice already handed over.
 */
export function exemptionNote(settings: unknown, regime: TaxRegime, rates: readonly number[]): string | null {
  if (!rates.some((rate) => Number(rate) === 0)) return null;
  const treatment = zeroRateTreatmentOf(settings);
  if (!treatment || !treatment.startsWith("E") || !zeroRateFitsRegime(treatment, regime)) return null;
  return EXEMPTION_TEXT[regime][treatment]?.() ?? null;
}

/** Each code's text: every regime has its exemptions in its own law (validations document 5.2). */
const EXEMPTION_TEXT: Record<TaxRegime, Partial<Record<ZeroRateTreatment, () => string>>> = {
  iva: {
    E1: () => t("invoice.pdf.exempt.iva.E1"),
    E2: () => t("invoice.pdf.exempt.iva.E2"),
    E3: () => t("invoice.pdf.exempt.iva.E3"),
    E4: () => t("invoice.pdf.exempt.iva.E4"),
    E5: () => t("invoice.pdf.exempt.iva.E5"),
    E6: () => t("invoice.pdf.exempt.iva.E6"),
  },
  igic: {
    E1: () => t("invoice.pdf.exempt.igic.E1"),
    E2: () => t("invoice.pdf.exempt.igic.E2"),
    E3: () => t("invoice.pdf.exempt.igic.E3"),
    E4: () => t("invoice.pdf.exempt.igic.E4"),
    E5: () => t("invoice.pdf.exempt.igic.E5"),
    E6: () => t("invoice.pdf.exempt.igic.E6"),
    E7: () => t("invoice.pdf.exempt.igic.E7"),
    E8: () => t("invoice.pdf.exempt.igic.E8"),
  },
  ipsi: {
    E1: () => t("invoice.pdf.exempt.ipsi.E1"),
    E2: () => t("invoice.pdf.exempt.ipsi.E2"),
    E3: () => t("invoice.pdf.exempt.ipsi.E3"),
    E4: () => t("invoice.pdf.exempt.ipsi.E4"),
    E5: () => t("invoice.pdf.exempt.ipsi.E5"),
    E6: () => t("invoice.pdf.exempt.ipsi.E6"),
  },
};
