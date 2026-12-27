import type { PaymentMethod } from "@prisma/client";

/**
 * Whether a paid payment is money the salon took when it was made.
 *
 * Paying with a gift card is not: the money came in the day the card was
 * sold, as a payment of its own. "Ingresos", "Cobros de hoy" and "Ventas de
 * hoy" added both, so a card of 28 sold and spent on the same day read 56.
 * What was paid with cards is given apart (giftCardAmount).
 */
export function isMoneyReceived(method: PaymentMethod | string): boolean {
  return method !== "gift_card";
}
