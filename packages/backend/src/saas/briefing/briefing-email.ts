import { DEFAULT_COUNTRY_PACK } from "@kira/shared";
import { appBaseUrl } from "../../common/app-base-url";
import { escapeHtml } from "../../common/html-escape";
import { formatUsd } from "../../platform/ai-spend";
import type { BriefingContact, BriefingFacts } from "./owner-briefing-data.service";
import type { SignalKind } from "./briefing-signals";
import { count, describeSignal, KIND_LABEL, type BriefingAction, type WrittenBriefing } from "./briefing-writer";

/** Reasons about the salon's own account: they can be written to whatever they chose about tips. */
const ACCOUNT_KINDS: ReadonlySet<SignalKind> = new Set<SignalKind>(["payment_failed", "support_waiting"]);

/** Signals listed under "También" at most. */
const OTHERS_LIMIT = 10;

/** Opens the draft in the owner's mail program. Nothing is sent. */
export function mailtoLink(to: string, subject: string, body: string): string {
  const address = encodeURIComponent(to).replace(/%40/g, "@");
  return `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\r?\n/g, "\r\n"))}`;
}

/** Who to write to, or why not. */
function contactLine(a: BriefingAction, contact: BriefingContact | undefined): { mailto: string | null; note: string } {
  // The answer goes in the case itself, not in a new email.
  if (a.signal.kind === "support_waiting") return { mailto: null, note: "Responde desde el caso, en la consola." };
  if (!contact) return { mailto: null, note: "Sin un email que funcione: mira su teléfono en la ficha." };
  if (contact.noTips && !ACCOUNT_KINDS.has(a.signal.kind)) {
    return { mailto: null, note: "Pidió no recibir consejos por correo: mejor no escribirle por esto." };
  }
  return { mailto: a.channel === "correo" ? mailtoLink(contact.email, a.subject, a.message) : null, note: contact.email };
}

const longDay = (day: string) =>
  new Date(`${day}T12:00:00.000Z`).toLocaleDateString(DEFAULT_COUNTRY_PACK.locale, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });

/**
 * Subject, HTML and text of the daily briefing. Everything from the
 * database and from the model is escaped.
 */
export function renderBriefingEmail(
  facts: BriefingFacts,
  briefing: WrittenBriefing,
  contacts: ReadonlyMap<string, BriefingContact>,
): { subject: string; html: string; text: string } {
  const base = appBaseUrl();
  const salonUrl = (id: string) => `${base}/saas/tenants/${encodeURIComponent(id)}`;
  const proposed = new Set(briefing.actions.map((a) => a.signal.salonId));
  const others = facts.signals.filter((s) => !proposed.has(s.salonId));
  const shown = others.slice(0, OTHERS_LIMIT);

  const y = facts.yesterday;
  const t = facts.totals;
  const figures = [
    `Ayer: ${count(y.signups, "alta", "altas")}, ${count(y.firstPayments, "primer pago", "primeros pagos")}, ${count(y.cancellations, "baja de pago", "bajas de pago")}, ${count(y.confirmedLeads, "contacto nuevo", "contactos nuevos")} de la web.`,
    `Ahora: ${count(t.paying, "salón paga", "salones pagan")}, ${t.trialing} en prueba, ${t.pastDue} con pago fallido, ${count(t.supportOpen, "caso", "casos")} de soporte sin abrir.`,
    `IA en ${facts.aiSpend.period}: ${formatUsd(facts.aiSpend.spentUsd)} $ de ${facts.aiSpend.limitUsd} $ (${Math.floor(facts.aiSpend.percent)} %).`,
  ];

  const actionsHtml = briefing.actions.map((a, i) => {
    const c = contactLine(a, contacts.get(a.signal.salonId));
    return `<div style="border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin:0 0 16px">
<p style="margin:0 0 4px"><strong>${i + 1}. <a href="${salonUrl(a.signal.salonId)}">${escapeHtml(a.signal.salonName)}</a></strong> · ${escapeHtml(KIND_LABEL[a.signal.kind])}</p>
<p style="margin:0 0 8px">${escapeHtml(a.why)}</p>
<p style="margin:0 0 8px;color:#64748b;font-size:13px">Datos: ${escapeHtml(describeSignal(a.signal))}</p>
<p style="margin:0 0 4px"><strong>${a.channel === "llamada" ? "Llamada" : "Correo"}:</strong> ${escapeHtml(a.subject)}</p>
<div style="white-space:pre-wrap;background:#f8fafc;border-radius:6px;padding:12px">${escapeHtml(a.message)}</div>
<p style="margin:8px 0 0;font-size:13px">${c.mailto ? `<a href="${escapeHtml(c.mailto)}">Abrir el borrador en tu correo</a> · ` : ""}${escapeHtml(c.note)}</p>
</div>`;
  });

  const more = others.length > shown.length ? `y ${others.length - shown.length} más en la consola.` : "";
  const origin =
    briefing.source === "ai"
      ? "Los salones y los datos salen de la base de datos; los textos los ha escrito una IA. Léelos antes de enviarlos."
      : "Los textos de hoy son plantillas, sin IA.";

  const html = `<!DOCTYPE html><html lang="es"><body style="font-family:-apple-system,Segoe UI,sans-serif;color:#0f172a;max-width:640px">
<h2>KiraRoom, ${escapeHtml(longDay(facts.day))}</h2>
<p style="font-size:16px">${escapeHtml(briefing.headline)}</p>
${actionsHtml.join("\n")}
${
  shown.length
    ? `<h3 style="margin-bottom:4px">También</h3><ul>${shown
        .map((s) => `<li><a href="${salonUrl(s.salonId)}">${escapeHtml(s.salonName)}</a>: ${escapeHtml(describeSignal(s))}</li>`)
        .join("")}</ul>${more ? `<p>${more}</p>` : ""}`
    : ""
}
<h3 style="margin-bottom:4px">Cifras</h3>
<ul>${figures.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>
<p><a href="${base}/saas">Abrir la consola</a></p>
<p style="color:#64748b;font-size:12px">${origin} KiraRoom no ha enviado nada a ningún salón.</p>
</body></html>`;

  const text = [
    `KiraRoom, ${longDay(facts.day)}`,
    briefing.headline,
    ...briefing.actions.map((a, i) => {
      const c = contactLine(a, contacts.get(a.signal.salonId));
      return [
        `\n${i + 1}. ${a.signal.salonName} (${KIND_LABEL[a.signal.kind]})`,
        a.why,
        `Datos: ${describeSignal(a.signal)}`,
        `${a.channel === "llamada" ? "Llamada" : "Correo"}: ${a.subject}`,
        a.message,
        c.note,
        salonUrl(a.signal.salonId),
      ].join("\n");
    }),
    ...(shown.length ? [`\nTambién\n${shown.map((s) => `- ${s.salonName}: ${describeSignal(s)}`).join("\n")}`, ...(more ? [more] : [])] : []),
    `\nCifras\n${figures.map((f) => `- ${f}`).join("\n")}`,
    `\n${base}/saas`,
    `${origin} KiraRoom no ha enviado nada a ningún salón.`,
  ].join("\n");

  const n = briefing.actions.length;
  return {
    subject: `[KiraRoom] Hoy: ${n === 0 ? "nada urgente" : n === 1 ? "1 cosa que hacer" : `${n} cosas que hacer`}`,
    html,
    text,
  };
}
