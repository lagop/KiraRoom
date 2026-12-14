"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Search, Bug } from "lucide-react";
import apiClient from "@/lib/api";
import { HelpArticleSummary, HelpIndex, plansLabel } from "@/lib/help";
import { SupportChat } from "./support-chat";
import { BugReportModal } from "../components/bug-report-modal";
import { useTranslations } from "@/lib/use-translation";
import { RichText } from "@/components/rich-text";

function ArticleLink({ a }: { a: HelpArticleSummary }) {
  const t = useTranslations();
  const plans = plansLabel(a.plans, t);
  return (
    <li>
      <Link href={`/dashboard/ayuda/${a.slug}`} className="group block rounded-lg px-2 py-1.5 hover:bg-gray-50">
        <span className="text-sm font-medium text-violet-800 group-hover:underline">{a.title}</span>
        {plans && <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">{plans}</span>}
        <span className="block text-xs text-gray-500">{a.summary}</span>
      </Link>
    </li>
  );
}

/** Ayuda: the help articles by topic, their search and the support assistant. */
export default function HelpPage() {
  const t = useTranslations();
  // useTranslations() gives a new t on every render: the load below reads it from here.
  const tRef = useRef(t);
  tRef.current = t;
  const [index, setIndex] = useState<HelpIndex | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<HelpArticleSummary[] | null>(null);
  const [showBugReport, setShowBugReport] = useState(false);

  useEffect(() => {
    apiClient
      .getHelpArticles()
      .then(setIndex)
      .catch(() => setError(tRef.current("helpCenter.loadError")));
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) {
      setResults(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      apiClient
        .searchHelpArticles(q)
        .then((r) => alive && setResults(r.results))
        .catch(() => alive && setResults([]));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query]);

  const byCategory = useMemo(() => {
    if (!index) return [];
    return index.categories
      .map((c) => ({ ...c, articles: index.articles.filter((a) => a.category === c.id) }))
      .filter((c) => c.articles.length > 0);
  }, [index]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t("helpCenter.title")}</h1>
        <p className="mt-1 text-sm text-gray-600">
          {t("helpCenter.intro")}
        </p>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <label htmlFor="help-search" className="sr-only">
          {t("helpCenter.searchLabel")}
        </label>
        <input
          id="help-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("helpCenter.searchPlaceholder")}
          className="w-full rounded-xl border border-gray-300 py-3 pl-10 pr-3 text-sm focus:border-violet-500 focus:outline-none focus:ring-1 focus:ring-violet-500"
        />
      </div>

      {results && (
        <section className="rounded-xl border border-gray-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-gray-900">{t("helpCenter.results")}</h2>
          {results.length === 0 ? (
            <p className="mt-2 text-sm text-gray-600">
              {t("helpCenter.noResults")}
            </p>
          ) : (
            <ul className="mt-2 space-y-1">
              {results.map((a) => (
                <ArticleLink key={a.slug} a={a} />
              ))}
            </ul>
          )}
        </section>
      )}

      <SupportChat />

      {error && <p className="text-sm text-red-700">{error}</p>}

      <div className="grid gap-4 md:grid-cols-2">
        {byCategory.map((c) => (
          <section key={c.id} className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="text-base font-semibold text-gray-900">{c.title}</h2>
            <p className="text-xs text-gray-500">{c.description}</p>
            <ul className="mt-2 space-y-0.5">
              {c.articles.map((a) => (
                <ArticleLink key={a.slug} a={a} />
              ))}
            </ul>
          </section>
        ))}
      </div>

      <section className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-gray-900">{t("helpCenter.bugTitle")}</h2>
          <p className="text-sm text-gray-600">
            <RichText
              text={t("helpCenter.bugText")}
              params={{ email: "info@kiraroom.com" }}
              marks={{
                a: (c) => (
                  <a href="mailto:info@kiraroom.com" className="font-medium text-violet-700 underline">
                    {c}
                  </a>
                ),
              }}
            />
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowBugReport(true)}
          className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          <Bug className="h-4 w-4" /> {t("helpCenter.bugButton")}
        </button>
      </section>
      <BugReportModal open={showBugReport} onClose={() => setShowBugReport(false)} />
    </div>
  );
}
