import type { HelpArticle } from './help-article';
import { GROUP_A_ARTICLES } from './articles/group-a';
import { GROUP_B_ARTICLES } from './articles/group-b';
import { GROUP_C_ARTICLES } from './articles/group-c';
import { GROUP_D_ARTICLES } from './articles/group-d';

/**
 * Every help article. Written from the code: when a screen changes, its
 * article changes in the same pull request (help-articles.spec.ts checks
 * that every link still points at a panel screen that exists).
 */
export const HELP_ARTICLES: readonly HelpArticle[] = [
  ...GROUP_A_ARTICLES,
  ...GROUP_B_ARTICLES,
  ...GROUP_C_ARTICLES,
  ...GROUP_D_ARTICLES,
];

export function helpArticle(slug: string): HelpArticle | undefined {
  return HELP_ARTICLES.find((a) => a.slug === slug);
}
