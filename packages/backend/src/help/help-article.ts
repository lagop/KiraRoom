/**
 * The help center: articles that explain how KiraRoom works, written from
 * what the panel really does. The panel lists and shows them (Ayuda), the
 * copilot and the support assistant search them to answer "¿cómo se hace…?".
 *
 * One source for everything: the articles live here, in the backend, and the
 * panel reads them through /help (no copy in the frontend bundle).
 */

export type HelpPlan = 'esencial' | 'pro' | 'empresa';

export type HelpCategoryId =
  | 'primeros-pasos'
  | 'agenda'
  | 'clientas'
  | 'equipo-servicios'
  | 'reservas-online'
  | 'caja'
  | 'facturas'
  | 'whatsapp-avisos'
  | 'marketing'
  | 'informes'
  | 'cuenta';

export interface HelpCategory {
  id: HelpCategoryId;
  title: string;
  description: string;
}

export interface HelpArticle {
  /** kebab-case, unique: the article's address (/dashboard/ayuda/<slug>). */
  slug: string;
  category: HelpCategoryId;
  /** What the salon wants to do, as they would ask it ("Cómo mover una cita"). */
  title: string;
  /** One sentence: what the article answers. */
  summary: string;
  /** Words salons use for this that are not in the title (synonyms, screen names). */
  keywords: string[];
  /** Plans that have it. Omitted = every plan. */
  plans?: HelpPlan[];
  /** Who can do it: 'managers' = owner and admin only. Omitted = everyone. */
  audience?: 'managers' | 'owner';
  /**
   * The panel screens it helps on, for the «?» panel (help-for-page.ts):
   * route prefixes such as '/dashboard/pos' (that page and every page under
   * it), with '*' for one segment of any value ('/dashboard/clients/*' = a
   * client's file) and a trailing '$' for that page only. '/dashboard' alone
   * is the home page only.
   */
  pages?: string[];
  /**
   * The article. A small Markdown subset, nothing else: paragraphs separated
   * by a blank line, `## ` subheadings, `1. ` and `- ` lists, `**bold**`, and
   * links to panel screens as `[Citas](/dashboard/appointments)`.
   */
  body: string;
}

export const HELP_CATEGORIES: HelpCategory[] = [
  { id: 'primeros-pasos', title: 'Primeros pasos', description: 'Dejar el salón listo para recibir reservas.' },
  { id: 'agenda', title: 'Agenda y citas', description: 'Crear, mover y cobrar citas; horarios y cierres.' },
  { id: 'clientas', title: 'Clientas', description: 'Fichas, importación, consentimientos y lista de espera.' },
  { id: 'equipo-servicios', title: 'Equipo y servicios', description: 'Profesionales, accesos, ausencias y servicios.' },
  { id: 'reservas-online', title: 'Reservas online', description: 'Página de reservas, widget, QR y recepcionista virtual.' },
  { id: 'caja', title: 'Caja y cobros', description: 'Cobrar en caja, cierre de caja, señales, bonos y tarjetas regalo.' },
  { id: 'facturas', title: 'Facturas y Verifactu', description: 'Facturas, rectificativas, datos fiscales y contabilidad.' },
  { id: 'whatsapp-avisos', title: 'WhatsApp y avisos', description: 'Recordatorios, WhatsApp del salón y SMS.' },
  { id: 'marketing', title: 'Marketing y fidelización', description: 'Campañas, promociones, fidelización y reseñas.' },
  { id: 'informes', title: 'Informes y comisiones', description: 'Analítica, comisiones y exportaciones.' },
  { id: 'cuenta', title: 'Plan, cuenta y seguridad', description: 'Plan, pagos de KiraRoom, accesos y seguridad.' },
];
