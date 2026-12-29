/** «Para llamar» in the console (backend saas/trial-calls.ts). */
export interface TrialCall {
  id: string;
  name: string;
  city: string | null;
  phone: string | null;
  owner: { name: string; email: string | null; lastLoginAt: string | null } | null;
  endedAt: string;
  inGrace: boolean;
  appointments: number;
  clients: number;
  noTips: boolean;
}

export interface TrialCalls {
  from: string;
  to: string;
  salons: TrialCall[];
}

/** What a tel: link takes: digits and a leading +. Null when there is nothing to dial. */
export function dialable(phone: string | null | undefined): string | null {
  const clean = (phone ?? "").replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
  return clean.replace("+", "").length >= 6 ? clean : null;
}
