import type { HelpArticle } from './help-article';
import { helpTokens, normaliseHelpText, searchHelp } from './help-search';
import { HELP_ARTICLES } from './help-articles';

const art = (slug: string, title: string, keywords: string[], body = 'Texto del artículo.', plans?: HelpArticle['plans']): HelpArticle => ({
  slug,
  category: 'agenda',
  title,
  summary: `Resumen de ${title}.`,
  keywords,
  body,
  plans,
});

const ARTICLES: HelpArticle[] = [
  art('mover-una-cita', 'Cómo mover o cancelar una cita', ['cambiar hora', 'reprogramar', 'anular']),
  art('recordatorios', 'Cómo activar los recordatorios', ['avisos', 'whatsapp', 'sms'], 'Los recordatorios salen un día antes.'),
  art('cierre-de-caja', 'Cómo hacer el cierre de caja', ['arqueo', 'cuadrar caja']),
  art('tarjetas-regalo', 'Cómo vender tarjetas regalo', ['bono regalo', 'cheque regalo'], 'Texto.', ['pro', 'empresa']),
];

describe('help search', () => {
  it('normalises accents, case and punctuation', () => {
    expect(normaliseHelpText('¿Cómo CAMBIO la Cita?')).toBe('como cambio la cita');
    expect(helpTokens('¿Cómo hago el arqueo de las cajas?')).toEqual(['arqueo', 'caja']);
  });

  it('finds by title words, plurals included', () => {
    expect(searchHelp(ARTICLES, 'mover citas')[0].article.slug).toBe('mover-una-cita');
  });

  it('finds by keywords the salon uses', () => {
    expect(searchHelp(ARTICLES, 'quiero hacer el arqueo')[0].article.slug).toBe('cierre-de-caja');
    expect(searchHelp(ARTICLES, 'no me llegan los avisos por whatsapp')[0].article.slug).toBe('recordatorios');
  });

  it('returns nothing for words no article has, or only stopwords', () => {
    expect(searchHelp(ARTICLES, 'zzzz')).toEqual([]);
    expect(searchHelp(ARTICLES, 'como que de la')).toEqual([]);
  });

  it('still returns an article of another plan (the salon may be asking whether it can)', () => {
    const hits = searchHelp(ARTICLES, 'tarjetas regalo', { plan: 'esencial' });
    expect(hits[0].article.slug).toBe('tarjetas-regalo');
  });

  it('respects the limit', () => {
    expect(searchHelp(ARTICLES, 'cómo', { limit: 2 }).length).toBeLessThanOrEqual(2);
  });

  it('answers common questions with the real articles', () => {
    for (const q of ['recordatorios', 'cierre de caja', 'factura rectificativa', 'importar clientas', 'widget web', 'cambiar de plan']) {
      expect(searchHelp(HELP_ARTICLES, q).length).toBeGreaterThan(0);
    }
  });
});
