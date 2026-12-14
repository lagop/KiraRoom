"use client";

import { useEffect, useMemo, useState, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tabs from "@radix-ui/react-tabs";
import { ArrowLeft, ExternalLink, HelpCircle, X } from "lucide-react";
import apiClient from "@/lib/api";
import type { HelpArticleFull, HelpArticleSummary } from "@/lib/help";
import { plansLabel } from "@/lib/help";
import {
  HELP_PANEL_OPEN,
  HELP_PANEL_TAB_KEY,
  type HelpPanelRequest,
  type HelpPanelTab,
  helpSlugFromHref,
  savedHelpTab,
} from "@/lib/help-panel";
import { pageContextFor } from "@/lib/page-context";
import { useTranslations } from "@/lib/use-translation";
import type { PageContext } from "@kira/shared";
import { SupportChat } from "../ayuda/support-chat";
import { HelpArticleContent } from "../ayuda/article-content";
import { CopilotPanel } from "../copilot/copilot-panel";

/** Below Tailwind's `sm`: the panel covers the whole screen. */
const PHONE = "(max-width: 639px)";

/** The articles for this screen, or one of them open. */
function HelpTab({
  pathname,
  pageContext,
  slug,
  onOpenArticle,
  onLeave,
}: {
  pathname: string;
  pageContext: PageContext | null;
  slug: string | null;
  onOpenArticle: (slug: string | null) => void;
  onLeave: () => void;
}) {
  const t = useTranslations();
  const [forPage, setForPage] = useState<{ matched: boolean; articles: HelpArticleSummary[] } | null>(null);
  const [listError, setListError] = useState(false);
  const [article, setArticle] = useState<HelpArticleFull | null>(null);
  const [articleMissing, setArticleMissing] = useState(false);

  useEffect(() => {
    let alive = true;
    setForPage(null);
    setListError(false);
    apiClient
      .getHelpForPage(pathname)
      .then((r) => alive && setForPage(r))
      .catch(() => alive && setListError(true));
    return () => {
      alive = false;
    };
  }, [pathname]);

  useEffect(() => {
    if (!slug) return;
    let alive = true;
    setArticle(null);
    setArticleMissing(false);
    apiClient
      .getHelpArticle(slug)
      .then((a) => alive && setArticle(a))
      .catch(() => alive && setArticleMissing(true));
    return () => {
      alive = false;
    };
  }, [slug]);

  return (
    <div className="space-y-6 px-5 py-4">
      {slug && (
        <div>
          <div className="mb-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onOpenArticle(null)}
              className="inline-flex items-center gap-1 rounded text-sm font-medium text-violet-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("helpPanel.back")}
            </button>
            <Link
              href={`/dashboard/ayuda/${slug}`}
              data-help-page
              onClick={onLeave}
              className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-gray-800"
            >
              {t("helpPanel.open_page")} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          {articleMissing && <p className="text-sm text-gray-700">{t("helpPanel.missing")}</p>}
          {!article && !articleMissing && <p className="text-sm text-gray-500">{t("helpPanel.loading")}</p>}
          {article && (
            <article>
              <HelpArticleContent article={article} compact />
            </article>
          )}
        </div>
      )}

      {/* Kept mounted while an article is open: a question on its way is not lost. */}
      <div className={slug ? "hidden" : "space-y-6"}>
        <section aria-labelledby="help-panel-for-page">
          <div className="flex items-baseline justify-between gap-2">
            <h3 id="help-panel-for-page" className="text-sm font-semibold text-gray-900">
              {forPage && !forPage.matched ? t("helpPanel.general") : t("helpPanel.for_screen")}
            </h3>
            {pageContext?.screen && <span className="truncate text-xs text-gray-500">{pageContext.screen}</span>}
          </div>
          {listError && <p className="mt-2 text-sm text-red-700">{t("helpPanel.load_error")}</p>}
          {!forPage && !listError && <p className="mt-2 text-sm text-gray-500">{t("helpPanel.loading")}</p>}
          {forPage && (
            <ul className="mt-2 space-y-1">
              {forPage.articles.map((a) => {
                const plans = plansLabel(a.plans, t);
                return (
                  <li key={a.slug}>
                    <button
                      type="button"
                      onClick={() => onOpenArticle(a.slug)}
                      className="group block w-full rounded-lg px-2 py-1.5 text-left hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                    >
                      <span className="text-sm font-medium text-violet-800 group-hover:underline">{a.title}</span>
                      {plans && (
                        <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">{plans}</span>
                      )}
                      <span className="block text-xs text-gray-500">{a.summary}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <Link
            href="/dashboard/ayuda"
            onClick={onLeave}
            className="mt-2 inline-block px-2 text-sm font-medium text-violet-700 hover:underline"
          >
            {t("helpPanel.all_help")}
          </Link>
        </section>

        <div className="border-t border-gray-100 pt-5">
          <SupportChat compact pageContext={pageContext} />
        </div>
      </div>
    </div>
  );
}

/**
 * The «?» button of the dashboard header and the panel it opens on the
 * right: Ayuda (the articles for this screen and the support assistant)
 * and the Copiloto. Both assistants are told which screen the person is
 * on. It remembers the last tab; other parts of the panel open it with
 * openHelpPanel (a HelpHint's «Saber más»).
 *
 * The Copiloto tab is the CopilotPanel the home page's floating button
 * used to open, for the same people (every salon role; in Esencial it
 * shows the same upgrade notice, as the API answers 403 there).
 */
export function HelpPanelButton() {
  const t = useTranslations();
  const pathname = usePathname() ?? "";
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<HelpPanelTab>("ayuda");
  const [slug, setSlug] = useState<string | null>(null);
  // The Copilot opens a conversation when it mounts: only once the tab is used.
  const [copilotSeen, setCopilotSeen] = useState(false);
  const pageContext = useMemo(() => pageContextFor(pathname), [pathname]);

  const chooseTab = (next: HelpPanelTab) => {
    setTab(next);
    if (next === "copiloto") setCopilotSeen(true);
    try {
      localStorage.setItem(HELP_PANEL_TAB_KEY, next);
    } catch {
      /* storage off */
    }
  };

  // The last tab, read after mount (the server has no localStorage).
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(HELP_PANEL_TAB_KEY);
    } catch {
      /* storage off */
    }
    setTab(savedHelpTab(saved));
  }, []);

  useEffect(() => {
    const onRequest = (e: Event) => {
      const request = (e as CustomEvent<HelpPanelRequest>).detail ?? {};
      if (request.tab) chooseTab(request.tab);
      setSlug(request.slug ?? null);
      setOpen(true);
    };
    window.addEventListener(HELP_PANEL_OPEN, onRequest);
    return () => window.removeEventListener(HELP_PANEL_OPEN, onRequest);
  }, []);

  // Another screen: its own articles, not the one open before.
  useEffect(() => {
    setSlug(null);
  }, [pathname]);

  useEffect(() => {
    if (open && tab === "copiloto") setCopilotSeen(true);
  }, [open, tab]);

  const leave = () => {
    if (window.matchMedia(PHONE).matches) setOpen(false);
  };

  // Links inside the panel: an article opens here; another screen of the
  // panel opens below it (and the panel closes on a phone, where it covers it).
  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const link = (e.target as HTMLElement).closest("a");
    if (!link || link.hasAttribute("data-help-page")) return;
    const href = link.getAttribute("href");
    const article = helpSlugFromHref(href);
    if (article) {
      e.preventDefault();
      e.stopPropagation();
      chooseTab("ayuda");
      setSlug(article);
      return;
    }
    if (href?.startsWith("/dashboard")) leave();
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen} modal={false}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="flex h-9 w-9 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 data-[state=open]:bg-violet-50 data-[state=open]:text-violet-700"
          aria-label={t("helpPanel.open")}
          title={t("helpPanel.open")}
        >
          <HelpCircle className="h-5 w-5" aria-hidden="true" />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          // Not modal: the page stays usable beside it on a computer. Above the
          // pages' own drawers (z-50), so «Saber más» in one shows its article.
          onInteractOutside={(e) => e.preventDefault()}
          onClickCapture={onClickCapture}
          className="fixed inset-y-0 right-0 z-[55] flex w-full flex-col border-l border-gray-200 bg-white shadow-2xl focus:outline-none sm:w-[440px]"
        >
          <Tabs.Root
            value={tab}
            onValueChange={(v) => chooseTab(savedHelpTab(v))}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="flex items-center justify-between gap-2 border-b border-gray-200 bg-gradient-to-r from-violet-50 to-white px-3 py-2">
              <Dialog.Title className="sr-only">{t("helpPanel.title")}</Dialog.Title>
              <Tabs.List aria-label={t("helpPanel.tabs_label")} className="flex gap-1">
                {(["ayuda", "copiloto"] as const).map((value) => (
                  <Tabs.Trigger
                    key={value}
                    value={value}
                    className="rounded-lg px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-white hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 data-[state=active]:bg-white data-[state=active]:text-violet-800 data-[state=active]:shadow-sm"
                  >
                    {t(value === "ayuda" ? "helpPanel.tab_help" : "helpPanel.tab_copilot")}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label={t("helpPanel.close")}
                  title={t("helpPanel.close")}
                  className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </Dialog.Close>
            </div>
            <Tabs.Content value="ayuda" className="min-h-0 flex-1 overflow-y-auto focus:outline-none">
              <HelpTab
                pathname={pathname}
                pageContext={pageContext}
                slug={slug}
                onOpenArticle={setSlug}
                onLeave={() => setOpen(false)}
              />
            </Tabs.Content>
            <Tabs.Content
              value="copiloto"
              forceMount
              className="flex min-h-0 flex-1 flex-col focus:outline-none data-[state=inactive]:hidden"
            >
              {copilotSeen && <CopilotPanel embedded pageContext={pageContext} />}
            </Tabs.Content>
          </Tabs.Root>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
