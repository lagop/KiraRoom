import { z } from 'zod';

/**
 * Which screen of the salon panel a question was asked from: the panel sends
 * it with each message to the Copilot and to the support assistant in Ayuda,
 * so they can answer about "this screen" ("¿qué es esto?", "¿cómo cobro
 * esta cita?").
 *
 * It is a hint for the model and nothing else: the ids are never an
 * authorization (every tool stays scoped to the caller's salon and role),
 * and the line built from it goes in the user turn, never in the system
 * prompt, whose bytes must not change (prompt caching).
 */

/** The ids a detail page may carry, and how the line names each one. */
export const PAGE_CONTEXT_ENTITIES = {
  clientId: 'de la clienta',
  appointmentId: 'de la cita',
  professionalId: 'del profesional',
} as const;

export type PageContextEntityKey = keyof typeof PAGE_CONTEXT_ENTITIES;

/** A cuid (c + 20–31 lowercase letters and digits) or a uuid: the panel's record ids. */
export const PAGE_CONTEXT_ID = /^(?:c[a-z0-9]{20,31}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** A panel route: /dashboard and up to six plain segments, no query, no dots. */
export const PAGE_CONTEXT_PATH = /^\/dashboard(?:\/[A-Za-z0-9_-]{1,64}){0,6}$/;

/** A screen's name as the menu says it: letters (accents too), digits, spaces and a little punctuation. */
export const PAGE_CONTEXT_SCREEN = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9 ,.·()/-]{1,60}$/;

const id = z.string().max(36).regex(PAGE_CONTEXT_ID, 'Not a record id');

export const PageContextSchema = z
  .object({
    path: z.string().max(200).regex(PAGE_CONTEXT_PATH, 'Not a panel path'),
    screen: z.string().max(60).regex(PAGE_CONTEXT_SCREEN, 'Not a screen name').optional(),
    clientId: id.optional(),
    appointmentId: id.optional(),
    professionalId: id.optional(),
  })
  // Only these keys: anything else is refused, not passed along.
  .strict();

export type PageContext = z.infer<typeof PageContextSchema>;

/**
 * The one line added to the user's turn, e.g.
 * «(La persona está en la pantalla «Ficha de clienta» (/dashboard/clients/…), id de la clienta: …)».
 * Empty when there is no context.
 */
export function pageContextLine(ctx: PageContext | null | undefined): string {
  if (!ctx) return '';
  const where = ctx.screen ? `«${ctx.screen}» (${ctx.path})` : ctx.path;
  const ids = (Object.keys(PAGE_CONTEXT_ENTITIES) as PageContextEntityKey[])
    .filter((k) => ctx[k])
    .map((k) => `id ${PAGE_CONTEXT_ENTITIES[k]}: ${ctx[k]}`);
  return `(La persona está en la pantalla ${where}${ids.length ? `, ${ids.join(', ')}` : ''}.)`;
}

/** The question as the model reads it: the screen line first, then what the person wrote. */
export function withPageContext(question: string, ctx: PageContext | null | undefined): string {
  const line = pageContextLine(ctx);
  return line ? `${line}\n${question}` : question;
}
