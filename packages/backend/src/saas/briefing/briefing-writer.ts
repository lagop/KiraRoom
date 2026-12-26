import type { BriefingFacts } from "./owner-briefing-data.service";
import type { BriefingSignal, SignalKind } from "./briefing-signals";

/**
 * What the model is asked for the daily briefing, and what is kept of its
 * answer. Pure; the call is in OwnerBriefingWriterService.
 *
 * The model never sees a salon's name or address: it gets codes (S1, S2)
 * and figures, and the names are put in afterwards. Less leaves KiraRoom,
 * and a salon cannot slip instructions to the model through its own name.
 */

export const MAX_ACTIONS = 3;
/** Signals the model chooses among. */
export const MAX_CANDIDATES = 8;

export type ActionChannel = "llamada" | "correo";

export interface BriefingAction {
  signal: BriefingSignal;
  /** Why today, in a sentence or two. */
  why: string;
  channel: ActionChannel;
  /** The draft: an email, or what to say on the phone. */
  subject: string;
  message: string;
}

export interface WrittenBriefing {
  headline: string;
  actions: BriefingAction[];
  /** "ai", or "rules" when the text comes from the templates below. */
  source: "ai" | "rules";
}

export const KIND_LABEL: Record<SignalKind, string> = {
  payment_failed: "Pago fallido",
  support_waiting: "Caso de soporte sin abrir",
  trial_grace: "Prueba terminada, en los días de margen",
  trial_ending: "La prueba está a punto de acabar",
  cancel_scheduled: "Baja programada",
  quiet_paying: "Paga, pero ha dejado de usar KiraRoom",
  stuck: "Atascado al empezar",
};

const STEP_LABEL: Record<string, string> = {
  wizardDone: "terminar el asistente de inicio",
  firstAppointment: "crear su primera cita",
  linkShared: "compartir su enlace de reservas",
  firstOnlineBooking: "recibir su primera reserva online",
};

/** The candidates as the model sees them, and which signal each code is. */
export function candidatesFor(signals: BriefingSignal[]): { ref: string; signal: BriefingSignal }[] {
  return signals.slice(0, MAX_CANDIDATES).map((signal, i) => ({ ref: `S${i + 1}`, signal }));
}

export const WRITE_BRIEFING_TOOL = {
  name: "write_briefing",
  description: "Entrega el informe del día. Llámala una sola vez.",
  input_schema: {
    type: "object",
    properties: {
      headline: { type: "string", description: "Una frase con lo más importante de hoy. Máximo 160 caracteres." },
      actions: {
        type: "array",
        maxItems: MAX_ACTIONS,
        items: {
          type: "object",
          properties: {
            salon: { type: "string", description: "El código del salón, por ejemplo S1." },
            why: { type: "string", description: "Por qué hoy, con los datos dados. Máximo 250 caracteres." },
            channel: { type: "string", enum: ["llamada", "correo"] },
            subject: { type: "string", description: "Asunto del correo, o el objetivo de la llamada. Máximo 90 caracteres." },
            message: { type: "string", description: "El correo listo para enviar, o el guion breve de la llamada. Máximo 900 caracteres." },
          },
          required: ["salon", "why", "channel", "subject", "message"],
        },
      },
    },
    required: ["headline", "actions"],
  },
} as const;

export const BRIEFING_SYSTEM_PROMPT = `Eres quien ayuda a dirigir KiraRoom, un programa de gestión para salones de belleza que se paga por suscripción. Cada mañana preparas un informe breve para la persona que lo dirige, que tiene entre 5 y 10 horas a la semana para el negocio.

Recibes las cifras de ayer y una lista de salones que necesitan atención, ya ordenada por urgencia. Cada salón lleva un código (S1, S2...). Elige como máximo ${MAX_ACTIONS} acciones, las que más pueden ayudar a que un salón se quede o empiece a pagar, y deja preparado el correo o el guion de la llamada. Entrega el resultado con write_briefing.

Qué significa cada motivo:
- payment_failed: ha fallado el cobro de su suscripción.
- support_waiting: nos escribió pidiendo ayuda y nadie ha abierto su caso. No sabes qué preguntó: no lo inventes, propón mirar el caso y responder.
- trial_grace: su prueba ya terminó y le quedan unos días de margen antes de pasar a solo lectura.
- trial_ending: su prueba termina pronto y no ha elegido plan.
- cancel_scheduled: paga, pero ha pedido la baja y sigue activo hasta la fecha.
- quiet_paying: paga, pero nadie entra ni crea citas desde hace semanas.
- stuck: se registró y todavía no tiene ninguna cita. pasoPendiente es lo primero que le falta.

Reglas:
- Usa solo los datos que recibes. No inventes cifras, nombres, motivos ni conversaciones anteriores.
- No ofrezcas descuentos, regalos, prórrogas ni condiciones especiales, y no digas precios. Si crees que ayudaría, dilo en "why" como idea para decidir.
- KiraRoom ya envía correos automáticos cuando falla un pago y cuando acaba la prueba. Lo que preparas es un mensaje personal: no repitas un aviso, ofrece ayuda.
- Propón una llamada cuando el salón usa KiraRoom de verdad y está a punto de decidir; un correo en los demás casos.
- Nombra al salón siempre con su código, también dentro de los mensajes. No sabes cómo se llama la persona: empieza el correo con "Hola:".
- Escribe en español de España, de tú, con frases cortas y sin suponer si es hombre o mujer. Sin emojis ni enlaces. Firma los correos como "El equipo de KiraRoom".
- Si solo hay uno o dos salones, da solo esas acciones.`;

/** The user turn: figures and codes, nothing that names a salon. */
export function briefingPrompt(facts: BriefingFacts, candidates: { ref: string; signal: BriefingSignal }[]): string {
  const data = {
    ayer: {
      altas: facts.yesterday.signups,
      primerosPagos: facts.yesterday.firstPayments,
      bajasDePago: facts.yesterday.cancellations,
      contactosNuevosDeLaWeb: facts.yesterday.confirmedLeads,
    },
    ahora: {
      salonesQuePagan: facts.totals.paying,
      enPrueba: facts.totals.trialing,
      conPagoFallido: facts.totals.pastDue,
      casosDeSoporteSinAbrir: facts.totals.supportOpen,
    },
    salones: candidates.map(({ ref, signal }) => ({ salon: ref, motivo: signal.kind, datos: signal.facts })),
  };
  return `Datos de hoy:\n${JSON.stringify(data, null, 1)}`;
}

function clip(value: unknown, max: number): string {
  const s = typeof value === "string" ? value.trim() : "";
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/**
 * What is kept of the model's answer: known salons, each once, at most
 * MAX_ACTIONS, cut to size, with the codes turned into names. Null when
 * nothing usable is left.
 */
export function briefingFrom(input: unknown, candidates: { ref: string; signal: BriefingSignal }[]): WrittenBriefing | null {
  const raw = (input ?? {}) as { headline?: unknown; actions?: unknown };
  const byRef = new Map(candidates.map((c) => [c.ref, c.signal]));
  // A replacer function: a "$&" in a salon's name must stay as it is.
  const named = (text: string) => text.replace(/\bS\d{1,2}\b/g, (ref) => byRef.get(ref)?.salonName ?? ref);

  const seen = new Set<string>();
  const actions: BriefingAction[] = [];
  for (const item of Array.isArray(raw.actions) ? raw.actions : []) {
    if (actions.length === MAX_ACTIONS) break;
    const a = (item ?? {}) as Record<string, unknown>;
    const ref = typeof a.salon === "string" ? a.salon.trim() : "";
    const signal = byRef.get(ref);
    const why = clip(a.why, 300);
    const message = clip(a.message, 1200);
    if (!signal || seen.has(ref) || !why || !message) continue;
    seen.add(ref);
    actions.push({
      signal,
      why: named(why),
      channel: a.channel === "llamada" ? "llamada" : "correo",
      subject: named(clip(a.subject, 120) || KIND_LABEL[signal.kind]),
      message: named(message),
    });
  }
  if (actions.length === 0) return null;
  return { headline: named(clip(raw.headline, 200)) || defaultHeadline(actions.length), actions, source: "ai" };
}

const defaultHeadline = (n: number) =>
  n === 0 ? "Hoy no hay nada urgente." : n === 1 ? "Hoy hay un salón que necesita atención." : `Hoy hay ${n} salones que necesitan atención.`;

export const count = (n: unknown, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The signal's reason in words, from its figures. */
export function describeSignal(s: BriefingSignal): string {
  const f = s.facts;
  const days = (n: unknown) => count(n, "día", "días");
  switch (s.kind) {
    case "payment_failed":
      return [
        typeof f.diasDesdeElFallo === "number" ? `El cobro falló hace ${days(f.diasDesdeElFallo)}` : "Ha fallado el cobro",
        typeof f.diasHastaLaSuspension === "number" ? `se suspende en ${days(f.diasHastaLaSuspension)}` : "",
      ]
        .filter(Boolean)
        .join("; ") + ".";
    case "support_waiting":
      return `Tiene ${count(f.casosSinAbrir, "caso de soporte", "casos de soporte")} sin abrir desde hace más de un día.`;
    case "trial_grace":
      return `Su prueba ha terminado y pasa a solo lectura en ${days(f.diasHastaModoLectura)}. Citas en 14 días: ${f.citasUltimos14Dias}.`;
    case "trial_ending":
      return `Su prueba acaba en ${days(f.diasHastaFinDePrueba)} y no ha elegido plan. Citas en 14 días: ${f.citasUltimos14Dias}.`;
    case "cancel_scheduled":
      return `Ha pedido la baja y se va en ${days(f.diasHastaLaBaja)}. Citas en 14 días: ${f.citasUltimos14Dias}.`;
    case "quiet_paying":
      return "Paga, pero en las dos últimas semanas nadie ha entrado ni ha creado citas.";
    case "stuck":
      return `Se registró hace ${days(f.diasDesdeAlta)} y no tiene citas. Le falta ${STEP_LABEL[String(f.pasoPendiente)] ?? "crear su primera cita"}.`;
  }
}

/** A plain draft per reason, for the days the model is not available. */
function templateFor(s: BriefingSignal): Pick<BriefingAction, "channel" | "subject" | "message"> {
  const mail = (subject: string, body: string) => ({
    channel: "correo" as const,
    subject,
    message: `Hola:\n\n${body}\n\nEl equipo de KiraRoom`,
  });
  switch (s.kind) {
    case "payment_failed":
      return mail("¿Te ayudamos con el pago?", `Hemos visto que no se ha podido cobrar la suscripción de ${s.salonName}. Suele ser una tarjeta caducada y se cambia en un minuto desde Facturación. Si necesitas ayuda, responde a este correo.`);
    case "support_waiting":
      return {
        channel: "correo",
        subject: "Responder a su caso de soporte",
        message: "Abre el caso en la consola y responde. Si vas a tardar, dile al menos cuándo tendrá respuesta.",
      };
    case "trial_grace":
    case "trial_ending":
      return mail("¿Cómo te ha ido con KiraRoom?", `Queremos saber cómo ha ido la prueba en ${s.salonName}. ¿Hay algo que te falte o que no te haya quedado claro? Responde a este correo y lo vemos contigo.`);
    case "cancel_scheduled":
      return mail("¿Qué podríamos haber hecho mejor?", `Hemos visto que has pedido la baja de ${s.salonName}. Nos ayudaría mucho saber el motivo. Si es algo que podemos arreglar, responde a este correo y lo miramos.`);
    case "quiet_paying":
      return mail("¿Va todo bien con KiraRoom?", `Hace unos días que no hay actividad en ${s.salonName}. ¿Ha surgido algún problema? Si te viene bien, lo repasamos contigo.`);
    case "stuck":
      return mail("¿Te ayudamos a empezar?", `Hemos visto que ${s.salonName} está dando los primeros pasos en KiraRoom. ¿Te has quedado en algún punto? Responde a este correo y te ayudamos a dejarlo listo.`);
  }
}

/** The briefing without the model: the most urgent signals and a plain draft. */
export function briefingFromRules(signals: BriefingSignal[]): WrittenBriefing {
  const actions = signals.slice(0, MAX_ACTIONS).map((signal) => ({ signal, why: describeSignal(signal), ...templateFor(signal) }));
  return { headline: defaultHeadline(actions.length), actions, source: "rules" };
}
