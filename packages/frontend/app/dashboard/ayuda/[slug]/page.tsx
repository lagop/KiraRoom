"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, MessageCircle } from "lucide-react";
import apiClient from "@/lib/api";
import { ChatMarkdownText } from "@/components/ui/chat-markdown-text";
import { HelpArticleFull, audienceLabel, helpSections, plansLabel } from "@/lib/help";

/** One help article, its sections, who has it, and the articles next to it. */
export default function HelpArticlePage({ params }: { params: { slug: string } }) {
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

  const plans = article ? plansLabel(article.plans) : null;
  const audience = article ? audienceLabel(article.audience) : null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/dashboard/ayuda" className="inline-flex items-center gap-1 text-sm font-medium text-violet-700 hover:underline">
        <ArrowLeft className="h-4 w-4" /> Ayuda
      </Link>

      {missing && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-700">
          Ese artículo no existe o ha cambiado de nombre. Búscalo en <Link href="/dashboard/ayuda" className="font-medium text-violet-700 underline">Ayuda</Link>.
        </div>
      )}

      {!article && !missing && <p className="text-sm text-gray-500">Cargando…</p>}

      {article && (
        <>
          <article className="rounded-xl border border-gray-200 bg-white p-6">
            <h1 className="text-2xl font-bold text-gray-900">{article.title}</h1>
            <p className="mt-1 text-gray-600">{article.summary}</p>
            {(plans || audience) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {plans && <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">{plans}</span>}
                {audience && <span className="rounded bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">{audience}</span>}
              </div>
            )}
            <div className="mt-5 space-y-5 text-gray-800">
              {helpSections(article.body).map((s, i) => (
                <section key={i}>
                  {s.heading && <h2 className="mb-2 text-lg font-semibold text-gray-900">{s.heading}</h2>}
                  {s.text && <ChatMarkdownText links text={s.text} className="space-y-3 text-[15px] leading-relaxed break-words" />}
                </section>
              ))}
            </div>
          </article>

          <div className="flex flex-col gap-3 rounded-xl border border-violet-200 bg-violet-50 p-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-violet-900">¿No resuelve tu duda? Pregúntaselo al asistente o envía el caso al equipo de KiraRoom.</p>
            <Link
              href="/dashboard/ayuda#asistente"
              className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-violet-700 px-3 py-2 text-sm font-medium text-white hover:bg-violet-800"
            >
              <MessageCircle className="h-4 w-4" /> Preguntar
            </Link>
          </div>

          {article.related.length > 0 && (
            <section>
              <h2 className="text-sm font-semibold text-gray-900">Relacionados</h2>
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
