"use client";

import { ChatMarkdownText } from "@/components/ui/chat-markdown-text";
import { HelpArticleFull, audienceLabel, helpSections, plansLabel } from "@/lib/help";
import { useTranslations } from "@/lib/use-translation";

/**
 * A help article's title, who has it and its sections: the article page
 * (/dashboard/ayuda/[slug]) and the «?» panel of the header draw it alike.
 */
export function HelpArticleContent({ article, compact = false }: { article: HelpArticleFull; compact?: boolean }) {
  const t = useTranslations();
  const plans = plansLabel(article.plans, t);
  const audience = audienceLabel(article.audience, t);
  const Title = compact ? "h3" : "h1";
  const Section = compact ? "h4" : "h2";
  return (
    <>
      <Title className={compact ? "text-lg font-semibold text-gray-900" : "text-2xl font-bold text-gray-900"}>{article.title}</Title>
      <p className={compact ? "mt-1 text-sm text-gray-600" : "mt-1 text-gray-600"}>{article.summary}</p>
      {(plans || audience) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {plans && <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">{plans}</span>}
          {audience && <span className="rounded bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">{audience}</span>}
        </div>
      )}
      <div className={compact ? "mt-4 space-y-4 text-gray-800" : "mt-5 space-y-5 text-gray-800"}>
        {helpSections(article.body).map((s, i) => (
          <section key={i}>
            {s.heading && (
              <Section className={compact ? "mb-1.5 text-base font-semibold text-gray-900" : "mb-2 text-lg font-semibold text-gray-900"}>
                {s.heading}
              </Section>
            )}
            {s.text && (
              <ChatMarkdownText
                links
                text={s.text}
                className={compact ? "space-y-2.5 text-sm leading-relaxed break-words" : "space-y-3 text-[15px] leading-relaxed break-words"}
              />
            )}
          </section>
        ))}
      </div>
    </>
  );
}
