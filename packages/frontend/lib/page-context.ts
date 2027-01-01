/**
 * The screen of the panel a question is asked from, for the «?» panel: the
 * Copilot and the support assistant get it with each message (as one line
 * on the question, see @kira/shared pageContextLine), so "¿qué es esto?"
 * has an answer. The ids are only a hint: the server still scopes every
 * tool to the salon and the role.
 *
 * Pure, tested in page-context.spec.ts.
 */
import { PAGE_CONTEXT_ID, PAGE_CONTEXT_PATH, type PageContext } from "@kira/shared";

/** A route of the panel, "[id]" for one segment of any value, and its name as the salon knows it. */
export const PANEL_SCREENS: ReadonlyArray<readonly [string, string]> = [
  ["/dashboard", "Inicio"],
  ["/dashboard/appointments", "Citas"],
  ["/dashboard/appointments/[id]", "Ficha de cita"],
  ["/dashboard/clients", "Clientas"],
  ["/dashboard/clients/import", "Importar datos"],
  ["/dashboard/clients/[id]", "Ficha de clienta"],
  ["/dashboard/wait-list", "Lista de espera"],
  ["/dashboard/conversaciones", "Conversaciones"],
  ["/dashboard/mis-ausencias", "Mis ausencias"],
  ["/dashboard/mis-comisiones", "Mis comisiones"],
  ["/dashboard/professionals", "Profesionales"],
  ["/dashboard/professionals/new", "Nuevo profesional"],
  ["/dashboard/professionals/[id]", "Perfil de profesional"],
  ["/dashboard/professionals/[id]/edit", "Editar profesional"],
  ["/dashboard/solicitudes-ausencia", "Solicitudes de ausencia"],
  ["/dashboard/services", "Servicios"],
  ["/dashboard/services/new", "Nuevo servicio"],
  ["/dashboard/commissions", "Comisiones"],
  ["/dashboard/pos", "Caja"],
  ["/dashboard/pos/products", "Productos"],
  ["/dashboard/payments", "Pagos"],
  ["/dashboard/billing", "Plan y suscripción"],
  ["/dashboard/billing/invoices", "Facturas"],
  ["/dashboard/billing/invoices/new", "Nueva factura"],
  ["/dashboard/gift-cards", "Tarjetas regalo"],
  ["/dashboard/email-campaigns", "Campañas de email"],
  ["/dashboard/marketing/whatsapp", "WhatsApp masivo"],
  ["/dashboard/promotions", "Promociones"],
  ["/dashboard/loyalty", "Fidelización"],
  ["/dashboard/reviews", "Reseñas"],
  ["/dashboard/compartir", "Comparte tu página"],
  ["/dashboard/recomendar", "Recomienda un salón"],
  ["/dashboard/analytics", "Analítica"],
  ["/dashboard/multi-location", "Multi-local"],
  ["/dashboard/notifications", "Notificaciones"],
  ["/dashboard/onboarding", "Primeros pasos"],
  ["/dashboard/copilot", "Copiloto"],
  ["/dashboard/copilot/usage", "Uso del copiloto"],
  ["/dashboard/settings/copiloto-voz", "Copiloto por voz"],
  ["/dashboard/ayuda", "Ayuda"],
  ["/dashboard/ayuda/[id]", "Artículo de ayuda"],
  ["/dashboard/settings", "Ajustes generales"],
  ["/dashboard/settings/salon", "Datos del salón"],
  ["/dashboard/settings/cierres", "Cierres y festivos"],
  ["/dashboard/settings/domain", "Web y dominio"],
  ["/dashboard/settings/widget", "Widget para tu web"],
  ["/dashboard/settings/calendar-feeds", "Calendarios"],
  ["/dashboard/settings/seguridad", "Seguridad"],
  ["/dashboard/settings/rebooking", "Recordatorios para volver a reservar"],
  ["/dashboard/settings/fiscal", "Cumplimiento fiscal español"],
  ["/dashboard/settings/accounting", "Contabilidad"],
  ["/dashboard/settings/cobros-online", "Cobros online"],
  ["/dashboard/settings/channels", "Canales del recepcionista virtual"],
  ["/dashboard/settings/whatsapp", "WhatsApp del salón"],
];

/** Detail pages whose "[id]" is a record the assistants can look up. */
const ENTITY_OF: Record<string, keyof Pick<PageContext, "clientId" | "appointmentId" | "professionalId">> = {
  clients: "clientId",
  appointments: "appointmentId",
  professionals: "professionalId",
};

/** A pathname without query, fragment or trailing slash. */
function cleanPath(pathname: string): string {
  const p = (pathname || "").split(/[?#]/)[0].trim();
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

/** The screen's name for a path: an exact route first, then a "[id]" one; null when the panel has no such screen. */
export function screenName(pathname: string): string | null {
  const have = cleanPath(pathname).split("/").filter(Boolean);
  let fallback: string | null = null;
  for (const [route, name] of PANEL_SCREENS) {
    const want = route.split("/").filter(Boolean);
    if (want.length !== have.length) continue;
    let literal = true;
    const ok = want.every((seg, i) => {
      if (seg === "[id]") {
        literal = false;
        return true;
      }
      return seg === have[i];
    });
    if (!ok) continue;
    if (literal) return name;
    fallback = fallback ?? name;
  }
  return fallback;
}

/**
 * What the panel sends with a question asked on `pathname`, or null outside
 * the panel. An id is only sent when it looks like one (a cuid or a uuid).
 */
export function pageContextFor(pathname: string): PageContext | null {
  const path = cleanPath(pathname);
  if (!PAGE_CONTEXT_PATH.test(path)) return null;
  const ctx: PageContext = { path };
  const screen = screenName(path);
  if (screen) ctx.screen = screen;
  const [, , section, id] = path.split("/");
  const key = ENTITY_OF[section];
  if (key && id && PAGE_CONTEXT_ID.test(id)) ctx[key] = id;
  return ctx;
}
