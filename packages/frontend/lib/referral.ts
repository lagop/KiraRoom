/** «Recomienda un salón» (backend payments/services/referral-rewards.service.ts). */
export interface MyReferral {
  code: string;
  url: string;
  signedUp: number;
  paying: number;
  monthsEarned: number;
  /** What a month of this salon's plan is worth, in cents. */
  monthCents: number;
  /** Whether a recommendation that pays now would earn her a month. */
  earnsNow: boolean;
  maxPerYear: number;
}
