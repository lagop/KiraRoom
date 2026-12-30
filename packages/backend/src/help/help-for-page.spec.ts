import * as fs from 'fs';
import * as path from 'path';
import { HELP_ARTICLES, helpArticle } from './help-articles';
import { HELP_FALLBACK_SLUGS, helpForPage, pagePatternScore } from './help-for-page';

/**
 * The «?» panel shows the articles for the screen the person is on. Every
 * section of the panel's menu has at least one, and the mapping only names
 * screens that exist.
 */

const FRONTEND = path.resolve(__dirname, '../../../frontend');

/** Every link of the panel's menu (frontend lib/dashboard-nav.ts), in order. */
const SIDEBAR_PATHS = [
  '/dashboard',
  '/dashboard/appointments',
  '/dashboard/clients',
  '/dashboard/wait-list',
  '/dashboard/conversaciones',
  '/dashboard/mis-ausencias',
  '/dashboard/mis-comisiones',
  '/dashboard/professionals',
  '/dashboard/solicitudes-ausencia',
  '/dashboard/services',
  '/dashboard/commissions',
  '/dashboard/pos',
  '/dashboard/pos/products',
  '/dashboard/payments',
  '/dashboard/billing/invoices',
  '/dashboard/gift-cards',
  '/dashboard/email-campaigns',
  '/dashboard/marketing/whatsapp',
  '/dashboard/promotions',
  '/dashboard/loyalty',
  '/dashboard/reviews',
  '/dashboard/compartir',
  '/dashboard/recomendar',
  '/dashboard/analytics',
  '/dashboard/settings',
  '/dashboard/billing',
  '/dashboard/settings/salon',
  '/dashboard/multi-location',
  '/dashboard/settings/cierres',
  '/dashboard/settings/domain',
  '/dashboard/settings/widget',
  '/dashboard/settings/calendar-feeds',
  '/dashboard/settings/seguridad',
  '/dashboard/settings/rebooking',
  '/dashboard/settings/fiscal',
  '/dashboard/settings/accounting',
  '/dashboard/settings/cobros-online',
  '/dashboard/settings/channels',
];

const UUID = '0b7e2a52-5c1e-4c8e-9a51-0d8d3f0e1a2b';

const slugs = (p: string, role = 'owner') => helpForPage(HELP_ARTICLES, p, { role }).articles.map((a) => a.slug);

/** Does the panel have a page for this pattern? ('*' and "[id]" folders match any segment.) */
function panelPageExists(pattern: string): boolean {
  const segments = pattern.replace(/\$$/, '').split('/').filter(Boolean);
  const walk = (dir: string, rest: string[]): boolean => {
    if (rest.length === 0) return fs.existsSync(path.join(dir, 'page.tsx'));
    const [head, ...tail] = rest;
    const dynamic = fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => /^\[[^.\]]+\]$/.test(d)) : [];
    if (head === '*') return dynamic.some((d) => walk(path.join(dir, d), tail));
    if (fs.existsSync(path.join(dir, head)) && walk(path.join(dir, head), tail)) return true;
    return dynamic.some((d) => walk(path.join(dir, d), tail));
  };
  return walk(path.join(FRONTEND, 'app'), segments);
}

describe('help for the screen (the «?» panel)', () => {
  it('the list above is the menu: every link of lib/dashboard-nav.ts, nothing else', () => {
    const nav = fs.readFileSync(path.join(FRONTEND, 'lib/dashboard-nav.ts'), 'utf8');
    const hrefs = [...nav.matchAll(/link\("[^"]+", "(\/dashboard[^"]*)"/g)].map((m) => m[1]);
    expect([...new Set(hrefs)].sort()).toEqual([...new Set(SIDEBAR_PATHS)].sort());
  });

  it.each(SIDEBAR_PATHS)('%s has at least one article of its own', (p) => {
    const res = helpForPage(HELP_ARTICLES, p, { role: 'owner' });
    expect(res.matched).toBe(true);
    expect(res.articles.length).toBeGreaterThanOrEqual(1);
    expect(res.articles.length).toBeLessThanOrEqual(3);
  });

  it('every article helps on some screen, and only on screens that exist', () => {
    const bad: string[] = [];
    for (const a of HELP_ARTICLES) {
      if (!a.pages?.length) bad.push(`${a.slug}: no pages`);
      for (const p of a.pages ?? []) {
        if (!/^\/dashboard(?:\/(?:[a-z0-9-]+|\*))*\$?$/.test(p)) bad.push(`${a.slug}: ${p} (not a pattern)`);
        else if (!panelPageExists(p)) bad.push(`${a.slug}: ${p} (no such page)`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('the general articles for an unmapped screen exist', () => {
    for (const s of HELP_FALLBACK_SLUGS) expect(helpArticle(s)).toBeDefined();
    const res = helpForPage(HELP_ARTICLES, '/dashboard/notifications', { role: 'owner' });
    expect(res.matched).toBe(false);
    expect(res.articles.map((a) => a.slug)).toEqual([...HELP_FALLBACK_SLUGS]);
    expect(helpForPage(HELP_ARTICLES, 'nonsense', {}).matched).toBe(false);
  });

  it('the most specific screen first', () => {
    expect(slugs('/dashboard/pos')[0]).toBe('cobrar-en-caja');
    expect(slugs('/dashboard/pos')).toContain('abrir-y-cerrar-la-caja');
    expect(slugs('/dashboard/pos/products')).toEqual(['productos-y-stock', 'cobrar-en-caja']);
    expect(slugs('/dashboard/clients/import')[0]).toBe('importar-servicios-y-citas');
    expect(slugs('/dashboard/clients/import')).toContain('importar-clientas');
    expect(slugs(`/dashboard/clients/${UUID}`)).toEqual([
      'anadir-clienta-y-ver-su-ficha',
      'unir-fichas-duplicadas',
      'copia-o-borrado-de-datos-de-una-clienta',
    ]);
    expect(slugs('/dashboard/clients')).toEqual(['anadir-clienta-y-ver-su-ficha', 'importar-clientas']);
    expect(slugs(`/dashboard/appointments/${UUID}`)[0]).toBe('cancelar-cita-o-marcar-no-presentada');
    expect(slugs('/dashboard/billing/invoices/new')[0]).toBe('hacer-una-factura-a-mano');
    expect(slugs('/dashboard/settings/fiscal')).toEqual(['datos-fiscales-del-salon', 'verifactu-y-ticketbai', 'facturo-con-otro-sistema']);
    // An article's main screen first: Servicios opens on how to create one, not on importing.
    expect(slugs('/dashboard/services')[0]).toBe('crear-servicio');
    expect(slugs('/dashboard', 'owner')).toEqual(['lista-optimiza-tu-salon', 'lista-para-la-primera-reserva-online', 'crear-una-cita']);
  });

  it('the home page and Plan y suscripción are exact: their articles do not leak below', () => {
    expect(slugs('/dashboard')).toContain('lista-optimiza-tu-salon');
    expect(slugs('/dashboard/services')).not.toContain('lista-optimiza-tu-salon');
    expect(slugs('/dashboard/billing')).toContain('contratar-o-cambiar-de-plan');
    expect(slugs('/dashboard/billing/invoices')).not.toContain('contratar-o-cambiar-de-plan');
  });

  it('for the team, the articles everyone can follow come first', () => {
    // Home: the managers' checklist first for the salon's management, how to book for a professional.
    expect(slugs('/dashboard', 'owner')[0]).toBe('lista-optimiza-tu-salon');
    expect(slugs('/dashboard', 'staff')[0]).toBe('crear-una-cita');
  });

  it('a trailing slash, a query or a fragment do not change the answer', () => {
    expect(slugs('/dashboard/pos/')).toEqual(slugs('/dashboard/pos'));
    expect(slugs('/dashboard/pos?tab=1#x')).toEqual(slugs('/dashboard/pos'));
  });
});

describe('pagePatternScore', () => {
  it('literal segments beat a wildcard, which beats a shorter prefix', () => {
    expect(pagePatternScore('/dashboard/clients/import', '/dashboard/clients/import')).toBe(30);
    expect(pagePatternScore('/dashboard/clients/*', '/dashboard/clients/import')).toBe(25);
    expect(pagePatternScore('/dashboard/clients', '/dashboard/clients/import')).toBe(20);
  });

  it('a wildcard needs a segment; $ and /dashboard are exact', () => {
    expect(pagePatternScore('/dashboard/clients/*', '/dashboard/clients')).toBeNull();
    expect(pagePatternScore('/dashboard/pos$', '/dashboard/pos/products')).toBeNull();
    expect(pagePatternScore('/dashboard/pos$', '/dashboard/pos')).toBe(20);
    expect(pagePatternScore('/dashboard', '/dashboard/pos')).toBeNull();
    expect(pagePatternScore('/dashboard', '/dashboard')).toBe(10);
    expect(pagePatternScore('/dashboard/pos', '/dashboard/payments')).toBeNull();
  });
});
