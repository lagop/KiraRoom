import type { HelpArticle, HelpPlan } from './help-article';

/**
 * Search over the help articles, no index and no model: a salon types
 * "cómo muevo una cita" or "no me llegan los recordatorios" and gets the
 * articles that share the most words with it, the title and keywords
 * counting most. Forty short articles: scoring all of them is instant.
 */

/** Words that say nothing about the topic (they would match every article). */
const STOPWORDS = new Set(
  (
    'a al algo algun alguna alguno como con cual cuando de del desde donde el ella ellos en entre era es esa ese eso esta este esto estoy ' +
    'fue ha hace hacer hago han hay la las le les lo los mas me mi mis muy no nos o os para pero poco por porque puede puedo que quiero se ' +
    'sea ser si sin sobre son su sus tambien te tengo ti tiene tu tus un una uno unos unas y ya yo quisiera necesito saber kiraroom panel ' +
    'hola gracias favor ayuda ayudame'
  ).split(' '),
);

/** Lowercase, no accents, letters and digits only. */
export function normaliseHelpText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim();
}

/**
 * A crude Spanish stem: the plural endings go, so "citas" matches "cita" and
 * "recordatorios" matches "recordatorio". Verb forms ("muevo", "mover") do
 * not meet: that is what each article's keywords are for.
 */
function stem(word: string): string {
  if (word.length > 5 && word.endsWith('es')) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith('s')) return word.slice(0, -1);
  return word;
}

export function helpTokens(text: string): string[] {
  return normaliseHelpText(text)
    .split(' ')
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map(stem);
}

interface Indexed {
  article: HelpArticle;
  title: Set<string>;
  keywords: Set<string>;
  summary: Set<string>;
  body: Set<string>;
  titleText: string;
}

const cache = new WeakMap<readonly HelpArticle[], Indexed[]>();

function indexOf(articles: readonly HelpArticle[]): Indexed[] {
  let indexed = cache.get(articles);
  if (!indexed) {
    indexed = articles.map((article) => ({
      article,
      title: new Set(helpTokens(article.title)),
      keywords: new Set(helpTokens(article.keywords.join(' '))),
      summary: new Set(helpTokens(article.summary)),
      body: new Set(helpTokens(article.body)),
      titleText: normaliseHelpText(article.title),
    }));
    cache.set(articles, indexed);
  }
  return indexed;
}

export interface HelpSearchHit {
  article: HelpArticle;
  score: number;
}

/**
 * The articles that answer `query` best, best first. Articles about a plan
 * the salon does not have still come back (the salon may be asking whether
 * it can), just after the others with the same score.
 */
export function searchHelp(
  articles: readonly HelpArticle[],
  query: string,
  opts: { limit?: number; plan?: HelpPlan | null } = {},
): HelpSearchHit[] {
  const words = [...new Set(helpTokens(query))];
  if (words.length === 0) return [];
  const phrase = normaliseHelpText(query);
  const hits: HelpSearchHit[] = [];
  for (const entry of indexOf(articles)) {
    let score = 0;
    let matched = 0;
    for (const w of words) {
      const s =
        (entry.title.has(w) ? 4 : 0) +
        (entry.keywords.has(w) ? 3 : 0) +
        (entry.summary.has(w) ? 2 : 0) +
        (entry.body.has(w) ? 1 : 0);
      if (s > 0) matched += 1;
      score += s;
    }
    if (score === 0) continue;
    // Most of the question's words in one article beats one word repeated.
    score += (matched / words.length) * 4;
    if (phrase.length > 3 && entry.titleText.includes(phrase)) score += 6;
    if (opts.plan && entry.article.plans && !entry.article.plans.includes(opts.plan)) score -= 0.5;
    hits.push({ article: entry.article, score });
  }
  hits.sort((a, b) => b.score - a.score || a.article.title.localeCompare(b.article.title, 'es'));
  return hits.slice(0, opts.limit ?? 5);
}
