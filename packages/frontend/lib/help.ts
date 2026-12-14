/**
 * Ayuda: the help articles and the support assistant, as the API returns
 * them (packages/backend/src/help). Pure helpers, tested in help.spec.ts.
 */
import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");

export type HelpPlan = "esencial" | "pro" | "empresa";

export interface HelpCategory {
  id: string;
  title: string;
  description: string;
}

export interface HelpArticleSummary {
  slug: string;
  category: string;
  title: string;
  summary: string;
  plans: HelpPlan[] | null;
  audience: "managers" | "owner" | null;
}

export interface HelpArticleFull extends HelpArticleSummary {
  keywords: string[];
  body: string;
  related: HelpArticleSummary[];
}

export interface HelpIndex {
  categories: HelpCategory[];
  articles: HelpArticleSummary[];
}

export interface SupportChatMessage {
  role: "user" | "assistant";
  content: string;
}

export type SupportCaseCategory = "error" | "cobros" | "facturas" | "cuenta" | "datos" | "otro";

export interface SupportCaseProposal {
  subject: string;
  summary: string;
  category: SupportCaseCategory;
}

export interface SupportAssistantReply {
  reply: string;
  articles: Array<{ slug: string; title: string }>;
  supportCase: SupportCaseProposal | null;
}

const PLAN_NAMES: Record<HelpPlan, string> = { esencial: "Esencial", pro: "Pro", empresa: "Empresa" };

/** "Plan Pro y Empresa", or null when every plan has it. */
export function plansLabel(plans: HelpPlan[] | null | undefined, t: Translate = es): string | null {
  if (!plans || plans.length === 0 || plans.length === 3) return null;
  const names = plans.map((p) => PLAN_NAMES[p]);
  const list =
    names.length === 1
      ? names[0]
      : t("libLeftovers.help.listAnd", { first: names.slice(0, -1).join(", "), last: names[names.length - 1] });
  return names.length === 1 ? t("libLeftovers.help.onePlan", { list }) : t("libLeftovers.help.plans", { list });
}

export function audienceLabel(audience: HelpArticleSummary["audience"], t: Translate = es): string | null {
  if (audience === "owner") return t("libLeftovers.help.audience.owner");
  if (audience === "managers") return t("libLeftovers.help.audience.managers");
  return null;
}

/** An article body in sections: the text before the first "## " heading, then one per heading. */
export function helpSections(body: string): Array<{ heading: string | null; text: string }> {
  const sections: Array<{ heading: string | null; text: string[] }> = [{ heading: null, text: [] }];
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    const h = /^##\s+(.*)$/.exec(line.trim());
    if (h) sections.push({ heading: h[1].trim(), text: [] });
    else sections[sections.length - 1].text.push(line);
  }
  return sections
    .map((s) => ({ heading: s.heading, text: s.text.join("\n").trim() }))
    .filter((s) => s.heading || s.text);
}

/** What the assistant may read back: the last messages, cut to the API's limits. */
export function supportHistory(messages: SupportChatMessage[], max = 12): SupportChatMessage[] {
  return messages.slice(-max).map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
}

const SUPPORT_CATEGORIES: SupportCaseCategory[] = ["error", "cobros", "facturas", "cuenta", "datos", "otro"];

/** The support case categories by name, in the salon's language. */
export function supportCategoryNames(t: Translate = es): Record<SupportCaseCategory, string> {
  return Object.fromEntries(
    SUPPORT_CATEGORIES.map((c) => [c, t(`libLeftovers.help.category.${c}`)]),
  ) as Record<SupportCaseCategory, string>;
}

/** In Spanish (kept for callers that have no translator). */
export const SUPPORT_CATEGORY_NAMES = supportCategoryNames();
