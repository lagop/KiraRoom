"use client";

import { FormEvent, useEffect, useId, useRef, useState } from "react";
import { Loader2, Send, LifeBuoy, CheckCircle2 } from "lucide-react";
import apiClient from "@/lib/api";
import { ChatMarkdownText } from "@/components/ui/chat-markdown-text";
import {
  SUPPORT_CATEGORY_NAMES,
  SupportCaseProposal,
  SupportChatMessage,
  supportHistory,
} from "@/lib/help";
import type { PageContext } from "@kira/shared";

/** The conversation survives going to an article and back (this tab only). */
const STORAGE_KEY = "kira-support-chat-v1";

interface Turn extends SupportChatMessage {
  supportCase?: SupportCaseProposal | null;
}

const SUGGESTIONS = [
  "¿Cómo activo los recordatorios de cita?",
  "¿Cómo hago el cierre de caja?",
  "¿Cómo comparto mi página de reservas?",
];

function CaseCard({ proposal, messages }: { proposal: SupportCaseProposal; messages: SupportChatMessage[] }) {
  const [subject, setSubject] = useState(proposal.subject);
  const [summary, setSummary] = useState(proposal.summary);
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  const send = async () => {
    setState("sending");
    setError("");
    try {
      await apiClient.sendSupportCase({
        subject: subject.trim(),
        summary: summary.trim(),
        category: proposal.category,
        messages: supportHistory(messages),
        currentUrl: typeof window !== "undefined" ? window.location.href : undefined,
      });
      setState("sent");
    } catch (err) {
      setError((err as Error)?.message || "No se ha podido enviar. Prueba otra vez en un momento.");
      setState("idle");
    }
  };

  if (state === "sent") {
    return (
      <div className="mt-2 flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
        <span>Enviado al equipo de KiraRoom. Te llegará un correo con el número de seguimiento y te responderemos por correo.</span>
      </div>
    );
  }

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm">
      <p className="font-medium text-violet-900">
        Caso para el equipo de KiraRoom · {SUPPORT_CATEGORY_NAMES[proposal.category]}
      </p>
      <p className="text-xs text-violet-800">Revísalo y cámbialo si quieres. No se envía hasta que pulses el botón.</p>
      <label className="block">
        <span className="text-xs font-medium text-gray-700">Asunto</span>
        <input
          value={subject}
          maxLength={120}
          onChange={(e) => setSubject(e.target.value)}
          className="mt-1 w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm"
        />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-gray-700">Qué pasa</span>
        <textarea
          value={summary}
          maxLength={1500}
          rows={4}
          onChange={(e) => setSummary(e.target.value)}
          className="mt-1 w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm"
        />
      </label>
      {error && <p className="text-xs text-red-700">{error}</p>}
      <button
        type="button"
        onClick={send}
        disabled={state === "sending" || !subject.trim() || !summary.trim()}
        className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-3 py-2 text-sm font-medium text-white hover:bg-violet-800 disabled:opacity-50"
      >
        {state === "sending" ? <Loader2 className="h-4 w-4 animate-spin" /> : <LifeBuoy className="h-4 w-4" />}
        Enviar al equipo de KiraRoom
      </button>
      <p className="text-xs text-gray-500">Se envía con esta conversación para que no tengas que repetirla.</p>
    </div>
  );
}

interface SupportChatProps {
  /** The screen the person is on, sent with each question (the «?» panel). */
  pageContext?: PageContext | null;
  /** Inside the «?» panel: no card of its own, the panel scrolls. */
  compact?: boolean;
}

/**
 * The support assistant: answers from the help articles and, when they do
 * not, prepares a case the person sends to the KiraRoom team herself. The
 * same conversation in Ayuda and in the «?» panel (this tab's sessionStorage).
 */
export function SupportChat({ pageContext = null, compact = false }: SupportChatProps = {}) {
  const inputId = useId();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const loaded = useRef(false);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) setTurns(JSON.parse(saved));
    } catch {
      /* nothing saved */
    }
    loaded.current = true;
  }, []);

  useEffect(() => {
    if (!loaded.current) return;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(turns.slice(-30)));
    } catch {
      /* storage full or off */
    }
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [turns]);

  const ask = async (text: string) => {
    const question = text.trim();
    if (!question || busy) return;
    const next: Turn[] = [...turns, { role: "user", content: question }];
    setTurns(next);
    setInput("");
    setBusy(true);
    setError("");
    try {
      const res = await apiClient.askSupportAssistant(supportHistory(next), pageContext);
      setTurns([...next, { role: "assistant", content: res.reply, supportCase: res.supportCase }]);
    } catch (err) {
      setError((err as Error)?.message || "No he podido responder. Prueba otra vez en un momento.");
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(input);
  };

  return (
    <section
      id={compact ? undefined : "asistente"}
      aria-labelledby={`${inputId}-title`}
      className={compact ? "" : "rounded-xl border border-gray-200 bg-white p-5"}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id={`${inputId}-title`} className={compact ? "text-base font-semibold text-gray-900" : "text-lg font-semibold text-gray-900"}>
            Pregunta al asistente
          </h2>
          <p className={compact ? "mt-0.5 text-xs text-gray-600" : "mt-0.5 text-sm text-gray-600"}>
            Responde con los artículos de ayuda a cualquier hora. Si no lo resuelve, te prepara el caso para el equipo de KiraRoom.
          </p>
        </div>
        {turns.length > 0 && (
          <button
            type="button"
            onClick={() => setTurns([])}
            className="shrink-0 text-xs font-medium text-gray-500 hover:text-gray-800"
          >
            Nueva conversación
          </button>
        )}
      </div>

      <div className={compact ? "mt-3 space-y-3" : "mt-4 max-h-[28rem] space-y-3 overflow-y-auto"} aria-live="polite">
        {turns.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void ask(s)}
                className="rounded-full border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-100"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {turns.map((t, i) =>
          t.role === "user" ? (
            <div key={i} className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-violet-700 px-3 py-2 text-sm text-white">
                {t.content}
              </div>
            </div>
          ) : (
            <div key={i} className="max-w-[92%]">
              <div className="rounded-2xl rounded-bl-sm bg-gray-100 px-3 py-2 text-gray-900">
                <ChatMarkdownText links text={t.content} />
              </div>
              {t.supportCase && <CaseCard proposal={t.supportCase} messages={turns.slice(0, i + 1)} />}
            </div>
          ),
        )}
        {busy && (
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Buscando en la ayuda…
          </div>
        )}
        <div ref={endRef} />
      </div>

      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}

      <form onSubmit={onSubmit} className="mt-4 flex gap-2">
        <label htmlFor={inputId} className="sr-only">
          Tu pregunta
        </label>
        <input
          id={inputId}
          value={input}
          maxLength={2000}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Escribe tu duda, por ejemplo: ¿cómo cambio el horario del salón?"
          className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-violet-500 focus:outline-none focus:ring-1 focus:ring-violet-500"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-3 py-2 text-sm font-medium text-white hover:bg-violet-800 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
          <span className="hidden sm:inline">Preguntar</span>
        </button>
      </form>
      <p className="mt-2 text-xs text-gray-500">
        Es una IA: puede equivocarse. Para cobros, facturas o algo que falla, te propondrá enviar el caso a una persona.
      </p>
    </section>
  );
}
