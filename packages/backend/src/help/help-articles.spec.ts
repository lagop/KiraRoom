import * as fs from 'fs';
import * as path from 'path';
import { HELP_CATEGORIES } from './help-article';
import { HELP_ARTICLES, helpArticle } from './help-articles';

/**
 * The help articles are written from the code: these checks keep them
 * usable as the panel changes (a link to a screen that no longer exists,
 * a duplicate address, Markdown the panel does not draw).
 */

const PANEL_APP = path.resolve(__dirname, '../../../frontend/app');

/** Does the panel have a page at this path? ("[id]" folders match any segment.) */
function panelRouteExists(href: string): boolean {
  const clean = href.split(/[?#]/)[0].replace(/\/$/, '');
  const segments = clean.split('/').filter(Boolean);
  const walk = (dir: string, rest: string[]): boolean => {
    if (rest.length === 0) return fs.existsSync(path.join(dir, 'page.tsx'));
    const [head, ...tail] = rest;
    if (fs.existsSync(path.join(dir, head)) && walk(path.join(dir, head), tail)) return true;
    const dynamic = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter((d) => /^\[[^.\]]+\]$/.test(d))
      : [];
    return dynamic.some((d) => walk(path.join(dir, d), tail));
  };
  return walk(PANEL_APP, segments);
}

const LINK = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;

describe('help articles', () => {
  it('there are articles in every category', () => {
    for (const c of HELP_CATEGORIES) {
      expect(HELP_ARTICLES.filter((a) => a.category === c.id).length).toBeGreaterThan(0);
    }
  });

  it('slugs are unique kebab-case and every article has its fields', () => {
    const seen = new Set<string>();
    for (const a of HELP_ARTICLES) {
      expect(a.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(seen.has(a.slug)).toBe(false);
      seen.add(a.slug);
      expect(HELP_CATEGORIES.map((c) => c.id)).toContain(a.category);
      expect(a.title.trim().length).toBeGreaterThan(5);
      expect(a.summary.trim().length).toBeGreaterThan(10);
      expect(a.body.trim().length).toBeGreaterThan(80);
      expect(Array.isArray(a.keywords)).toBe(true);
      for (const p of a.plans ?? []) expect(['esencial', 'pro', 'empresa']).toContain(p);
      if (a.audience) expect(['managers', 'owner']).toContain(a.audience);
      expect(helpArticle(a.slug)).toBe(a);
    }
  });

  it('every link points at a panel screen that exists', () => {
    const broken: string[] = [];
    for (const a of HELP_ARTICLES) {
      for (const m of a.body.matchAll(LINK)) {
        const href = m[2];
        if (!href.startsWith('/dashboard')) broken.push(`${a.slug}: ${href} (not a panel path)`);
        else if (href.startsWith('/dashboard/ayuda/')) {
          if (!helpArticle(href.slice('/dashboard/ayuda/'.length))) broken.push(`${a.slug}: ${href} (no such article)`);
        } else if (!/^\/dashboard(?:\/[A-Za-z0-9_\-/]*)?$/.test(href)) broken.push(`${a.slug}: ${href} (characters the panel does not link)`);
        else if (!panelRouteExists(href)) broken.push(`${a.slug}: ${href} (no page)`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('bodies use only the Markdown the panel draws', () => {
    const bad: string[] = [];
    for (const a of HELP_ARTICLES) {
      for (const line of a.body.split('\n')) {
        const t = line.trim();
        if (/^#(?!# )/.test(t) || /^###/.test(t)) bad.push(`${a.slug}: heading other than "## " → ${t}`);
        if (/^\|/.test(t)) bad.push(`${a.slug}: table → ${t}`);
        if (/^>/.test(t)) bad.push(`${a.slug}: quote → ${t}`);
        if (/<[a-z][^>]*>/i.test(t)) bad.push(`${a.slug}: HTML → ${t}`);
        if (/`/.test(t)) bad.push(`${a.slug}: code → ${t}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('says «la dirección del salón», never «la dueña» or «el dueño»', () => {
    const hits = HELP_ARTICLES.filter((a) => /\b(dueña|dueño|dueñas|dueños)\b/i.test(`${a.title} ${a.summary} ${a.body}`));
    expect(hits.map((a) => a.slug)).toEqual([]);
  });
});
