import type { HelpArticle } from './help-article';

/**
 * The help articles for the screen the person is on (the «?» panel in the
 * panel's header): each article says which screens it helps on (its
 * `pages`), and the most specific match wins. No model, no index: some
 * sixty articles with a couple of patterns each.
 */

/** For a screen no article is about: the everyday tasks and how to ask for help. */
export const HELP_FALLBACK_SLUGS = ['crear-una-cita', 'cobrar-en-caja', 'reportar-un-problema-y-acceso-de-soporte'] as const;

/** How many articles the panel shows. */
export const HELP_FOR_PAGE_LIMIT = 3;

/** A panel path, cleaned: no query or fragment, no trailing slash. */
export function normalisePanelPath(path: string): string {
  const clean = path.split(/[?#]/)[0].trim();
  return clean.length > 1 ? clean.replace(/\/+$/, '') : clean;
}

/**
 * How specifically `pattern` matches `path`, or null when it does not:
 * 10 per literal segment and 5 per '*' segment, so '/dashboard/clients/import'
 * beats '/dashboard/clients/*', which beats '/dashboard/clients'.
 */
export function pagePatternScore(pattern: string, path: string): number | null {
  const exact = pattern.endsWith('$') || pattern === '/dashboard';
  const want = pattern.replace(/\$$/, '').split('/').filter(Boolean);
  const have = normalisePanelPath(path).split('/').filter(Boolean);
  if (have.length < want.length || (exact && have.length !== want.length)) return null;
  let score = 0;
  for (let i = 0; i < want.length; i++) {
    if (want[i] === '*') score += 5;
    else if (want[i] === have[i]) score += 10;
    else return null;
  }
  return score;
}

/**
 * The best score of an article's patterns on `path` and where that pattern
 * sits in its list (an article's first screen is its main one), or null
 * when none matches.
 */
function articleScore(article: HelpArticle, path: string): { score: number; position: number } | null {
  let best: { score: number; position: number } | null = null;
  (article.pages ?? []).forEach((pattern, position) => {
    const score = pagePatternScore(pattern, path);
    if (score !== null && (best === null || score > best.score)) best = { score, position };
  });
  return best;
}

export interface HelpForPage {
  articles: HelpArticle[];
  /** False when no article is about this screen and the general ones came back. */
  matched: boolean;
}

/**
 * The articles for `path`, best first: the most specific pattern first; for
 * someone who does not manage the salon, the articles everyone can follow
 * before the managers' ones; then the articles whose main screen this is;
 * then the order they are written in.
 */
export function helpForPage(
  articles: readonly HelpArticle[],
  path: string,
  opts: { role?: string | null; limit?: number } = {},
): HelpForPage {
  const limit = opts.limit ?? HELP_FOR_PAGE_LIMIT;
  const manager = opts.role === 'owner' || opts.role === 'admin';
  const hits: Array<{ article: HelpArticle; score: number; position: number; forThem: number; index: number }> = [];
  articles.forEach((article, index) => {
    const match = articleScore(article, path);
    if (match === null) return;
    hits.push({ article, ...match, forThem: manager || !article.audience ? 1 : 0, index });
  });
  hits.sort((a, b) => b.score - a.score || b.forThem - a.forThem || a.position - b.position || a.index - b.index);
  if (hits.length > 0) return { articles: hits.slice(0, limit).map((h) => h.article), matched: true };
  const fallback = HELP_FALLBACK_SLUGS.map((slug) => articles.find((a) => a.slug === slug)).filter(
    (a): a is HelpArticle => Boolean(a),
  );
  return { articles: fallback.slice(0, limit), matched: false };
}
