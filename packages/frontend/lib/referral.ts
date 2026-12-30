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

/** The month a salon gets because another one recommended KiraRoom to it. */
export interface ReceivedReferral {
  /** The salon that recommended it. */
  from: string;
  /** "pending": it comes when this salon pays its first invoice. */
  status: "pending" | "credited";
  /** What was credited, in cents. */
  cents: number | null;
}
