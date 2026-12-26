"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, MessageCircle } from "lucide-react";
import apiClient from "@/lib/api";
import { HelpArticleFull } from "@/lib/help";
import { HelpArticleContent } from "../article-content";
import { useTranslations } from "@/lib/use-translation";
import { RichText } from "@/components/rich-text";

/** One help article, its sections, who has it, and the articles next to it. */
export default function HelpArticlePage() {
  const params = useParams<{ slug: string }>();
  const t = useTranslations();
  const [article, setArticle] = useState<HelpArticleFull | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let alive = true;
    setArticle(null);
    setMissing(false);
    apiClient
      .getHelpArticle(params.slug)
      .then((a) => alive && setArticle(a))
      .catch(() => alive && setMissing(true));
    return () => {
      alive = false;
    };
  }, [params.slug]);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/dashboard/ayuda" className="inline-flex items-center gap-1 text-sm font-medium text-violet-700 hover:underline">
        <ArrowLeft className="h-4 w-4" /> {t("helpCenter.title")}
      </Link>

      {missing && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-700">
          <RichText
            text={t("helpCenter.missing")}
            marks={{
              a: (c) => (
                <Link href="/dashboard/ayuda" className="font-medium text-violet-700 underline">
                  {c}
                </Link>
              ),
            }}
          />
        </div>
      )}

      {!article && !missing && <p className="text-sm text-gray-500">{t("helpCenter.loading")}</p>}

      {article && (
        <>
          <article className="rounded-xl border border-gray-200 bg-white p-6">
            <HelpArticleContent article={article} />
          </article>

          <div className="flex flex-col gap-3 rounded-xl border border-violet-200 bg-violet-50 p-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-violet-900">{t("helpCenter.stillStuck")}</p>
            <Link
              href="/dashboard/ayuda#asistente"
              className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-violet-700 px-3 py-2 text-sm font-medium text-white hover:bg-violet-800"
            >
              <MessageCircle className="h-4 w-4" /> {t("helpCenter.ask")}
            </Link>
          </div>

          {article.related.length > 0 && (
            <section>
              <h2 className="text-sm font-semibold text-gray-900">{t("helpCenter.related")}</h2>
              <ul className="mt-2 space-y-1">
                {article.related.map((r) => (
                  <li key={r.slug}>
                    <Link href={`/dashboard/ayuda/${r.slug}`} className="text-sm font-medium text-violet-700 hover:underline">
                      {r.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
