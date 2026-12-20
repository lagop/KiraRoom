"use client";

/**
 * P2A-staff-copilot: slide-over chat panel for the in-app assistant.
 * Used in the Copiloto tab of the header's «?» panel (embedded) and as a
 * focused page on /dashboard/copilot.
 */

import { useState, useRef, useEffect, type ReactNode } from "react";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale } from "@/lib/salon-money";
import { DEFAULT_LOCALE } from "@/lib/date-format";
import { X, Send, Loader2, Sparkles, AlertCircle, MessageSquarePlus, Lock } from "lucide-react";
import type { AssistantConversation } from "@/lib/api";
import { useCopilotConversation } from "./use-copilot-conversation";
import { useVoiceCopilot } from "./use-voice-copilot";
import { VoiceBar, VoiceButton } from "./voice-bar";
import { BriefingCard } from "./briefing-card";
import { ApprovalChip } from "./approval-chip";
import { UpgradePrompt } from "./upgrade-prompt";
import { FeedbackBar } from "./feedback-bar";
import { QuickPrompts } from "./quick-prompts";
import { getCurrentUser } from "@/lib/utils";
import { ChatMarkdownText } from "@/components/ui/chat-markdown-text";
import type { PageContext } from "@kira/shared";

export interface CopilotPanelProps {
  /** When true the panel takes the full width (used on the focused /copilot page). */
  fullPage?: boolean;
  /** Optional close handler — if omitted, the panel renders without an X button (full-page mode). */
  onClose?: () => void;
  /** Inside another panel (the header's «?» panel): fills it, no fixed position of its own. */
  embedded?: boolean;
  /** The screen the person is on, sent with each question as a hint. */
  pageContext?: PageContext | null;
  /** «¿Mi siguiente cita?», «¿Qué me queda hoy?», «Clienta actual» above the input. */
  quickPrompts?: boolean;
  /**
   * The phone's layout (mobile-copilot-shell.tsx): a slim top bar, big tap
   * targets, 16 px text in the input (iOS zooms into smaller), and room for
   * the notch and the home bar (safe-area insets).
   */
  compact?: boolean;
  /** Compact only: at the start of the top bar (the way back to the full panel). */
  headerStart?: ReactNode;
  /** Compact only: pad the top bar for the notch (the installed app, full screen). */
  safeAreaTop?: boolean;
}

export function CopilotPanel({
  fullPage = false,
  onClose,
  embedded = false,
  pageContext = null,
  quickPrompts = false,
  compact = false,
  headerStart = null,
  safeAreaTop = false,
}: CopilotPanelProps) {
  const t = useTranslations();
  const dateLocale = useSalonDateLocale();
  const { state, send, clear, refresh, openConversation, conversations, tier, costCapReached } =
    useCopilotConversation(pageContext);
  const voice = useVoiceCopilot(send, refresh);
  const sendTyped = async (text: string) => {
    const reply = await send(text);
    if (reply) voice.readReply(reply.message.content);
  };
  // Read after mount, as in the dashboard header: the server has no
  // localStorage, and /dashboard/copilot is rendered there first.
  const [user, setUser] = useState<ReturnType<typeof getCurrentUser>>(null);
  useEffect(() => {
    setUser(getCurrentUser());
  }, []);
  const role = user?.role ?? "staff";
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll to the latest message whenever the list changes.
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [state.messages.length]);

  // Always Kira: the intro used to put "" in {name} once signed in
  // ("Hola, soy , tu copiloto").
  const assistantName = "Kira";
  const intro = t("copilot.intro");
  const roleLabel = t(`copilot.roles.${role}`);

  // P2A-staff-copilot-sprint15: free-tier tenants can't reach this
  // component (FeatureGuard returns 403). But if the user just
  // downgraded mid-session we still want to show a clean message.
  if (tier === "free") {
    return (
      <div className={fullPage || embedded ? "flex flex-col h-full bg-white" : "fixed inset-y-0 right-0 w-full sm:w-[480px] bg-white shadow-2xl flex flex-col z-40 border-l border-gray-200"}>
        <header className="flex items-center justify-between px-5 py-4 border-b border-gray-200 bg-gradient-to-r from-purple-50 to-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-purple-600 flex items-center justify-center text-white shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-gray-900 truncate">
                {t("copilot.plan_label", { plan: t(`copilot.plans.${tier}`) })}
              </h2>
              <p className="text-xs text-gray-500">{t("copilot.not_in_plan")}</p>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t("copilot.close")}
              title={t("copilot.close")}
              className="p-2 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-lg"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          )}
        </header>
        <div className="flex-1 overflow-y-auto p-5 bg-gray-50">
          <UpgradePrompt plan="pro" />
        </div>
      </div>
    );
  }

  return (
    <div
      className={
        fullPage || embedded
          ? "flex flex-col h-full bg-white"
          : "fixed inset-y-0 right-0 w-full sm:w-[480px] bg-white shadow-2xl flex flex-col z-40 border-l border-gray-200"
      }
    >
      {/* Header */}
      <header
        className={
          compact
            ? `flex items-center justify-between gap-2 px-2 py-1.5 border-b border-gray-200 bg-gradient-to-r from-purple-50 to-white ${
                safeAreaTop ? "pt-[max(0.375rem,env(safe-area-inset-top))]" : ""
              }`
            : "flex items-center justify-between px-5 py-4 border-b border-gray-200 bg-gradient-to-r from-purple-50 to-white"
        }
      >
        <div className={`flex items-center min-w-0 ${compact ? "gap-2" : "gap-3"}`}>
          {compact && headerStart}
          <div
            className={`${compact ? "w-8 h-8" : "w-10 h-10"} rounded-full bg-purple-600 flex items-center justify-center text-white shrink-0`}
          >
            <Sparkles className={compact ? "w-4 h-4" : "w-5 h-5"} />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-gray-900 truncate">
              {t("copilot.title")}
            </h2>
            <p className="text-xs text-gray-500">
              {assistantName} · {roleLabel.startsWith("copilot.") ? role : roleLabel}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {/* B12: the earlier conversations, to go back to one. */}
          {conversations.length > 1 && (
            <select
              aria-label={t("copilot.history")}
              title={t("copilot.history")}
              value={state.conversation?.id ?? ""}
              onChange={(e) => openConversation(e.target.value)}
              disabled={state.sending}
              className="max-w-[9rem] text-xs border border-gray-300 rounded-md px-1.5 py-1 bg-white text-gray-700"
            >
              {conversations.map((c) => (
                <option key={c.id} value={c.id}>
                  {conversationLabel(c, t, dateLocale)}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={clear}
            title={t("copilot.clear")}
            aria-label={t("copilot.clear")}
            className={`${compact ? "h-11 w-11 flex items-center justify-center" : "p-2"} text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-lg`}
          >
            <MessageSquarePlus className={compact ? "w-5 h-5" : "w-4 h-4"} aria-hidden="true" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t("copilot.close")}
              title={t("copilot.close")}
              className="p-2 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-lg"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {/* Messages */}
      <div
        ref={scrollRef}
        className={`flex-1 overflow-y-auto overscroll-contain ${compact ? "px-3" : "px-5"} py-4 space-y-4 bg-gray-50`}
      >
        {costCapReached && (
          <div className="bg-amber-50 border border-amber-300 text-amber-900 text-sm rounded-lg p-3">
            {t("copilot.cost_cap")}
          </div>
        )}
        {state.loading && state.messages.length === 0 && (
          <div className="flex items-center justify-center h-full text-gray-400">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        )}

        {state.messages.length === 0 && !state.loading && (
          <>
            <BriefingCard />
            <div className="bg-white border border-gray-200 rounded-xl p-5 text-sm text-gray-700 leading-relaxed">
              {intro}
            </div>
          </>
        )}

        {state.messages.map((m) => {
          if (m.role === "user") {
            return <UserBubble key={m.id} content={m.content} />;
          }
          if (m.role === "approval" && m.pendingActionId && m.toolName) {
            return (
              <ApprovalChip
                key={m.id}
                approvalId={m.pendingActionId}
                toolName={m.toolName}
                preview={m.content}
                // The action's real state (M9). A message sent just now
                // and not refetched yet has none: pending for 5 minutes.
                approval={
                  m.approval ?? {
                    status: "pending",
                    expiresAt: new Date(new Date(m.createdAt).getTime() + 5 * 60 * 1000).toISOString(),
                  }
                }
                onResolved={() => {
                  voice.cardAnswered();
                  refresh();
                }}
              />
            );
          }
          return (
            <div key={m.id}>
              <AssistantBubble content={m.content} />
              <FeedbackBar messageId={m.id} />
            </div>
          );
        })}

        {state.error && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex items-start gap-2 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{state.error}</span>
          </div>
        )}
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (state.sending || !input.trim()) return;
          const value = input;
          setInput("");
          void sendTyped(value);
        }}
        className={
          compact
            ? "border-t border-gray-200 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white"
            : "border-t border-gray-200 p-4 bg-white"
        }
      >
        <VoiceBar voice={voice} />
        {quickPrompts && (
          <QuickPrompts
            disabled={state.sending || state.loading}
            onPick={(text) => {
              if (state.sending) return;
              void sendTyped(text);
            }}
          />
        )}
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                (e.currentTarget.form as HTMLFormElement)?.requestSubmit();
              }
            }}
            placeholder={t("copilot.placeholder")}
            aria-label={t("copilot.input_label")}
            rows={compact ? 1 : 2}
            disabled={state.sending || state.loading}
            className={`flex-1 resize-none border border-gray-300 rounded-lg px-3 py-2 ${
              compact ? "text-base min-h-[44px]" : "text-sm"
            } focus:outline-none focus:ring-2 focus:ring-purple-500 disabled:opacity-50`}
          />
          <VoiceButton voice={voice} compact={compact} disabled={state.sending || state.loading} />
          <button
            type="submit"
            disabled={state.sending || !input.trim()}
            className={`bg-purple-600 text-white ${
              compact ? "h-11 w-11 flex items-center justify-center" : "p-2.5"
            } rounded-lg hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed shrink-0`}
            title={t("copilot.send")}
            aria-label={t("copilot.send")}
          >
            {state.sending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
        </div>
        {(!compact || state.messages.length === 0) && (
          <p className="text-[11px] text-gray-400 mt-1.5 leading-snug">
            {t("copilot.free_input_intro")}
          </p>
        )}
      </form>
    </div>
  );
}

/** A conversation in the history: its title, or when it was last used. */
function conversationLabel(c: AssistantConversation, t: (key: string) => string, locale: string = DEFAULT_LOCALE): string {
  if (c.title) return c.title;
  const d = new Date(c.updatedAt);
  return Number.isNaN(d.getTime())
    ? t("copilot.conversationFallback")
    : d.toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function UserBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] bg-purple-600 text-white rounded-2xl rounded-tr-sm px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap">
        {content}
      </div>
    </div>
  );
}

function AssistantBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-start">
      <div className="max-w-[90%] bg-white border border-gray-200 text-gray-900 rounded-2xl rounded-tl-sm px-4 py-2.5 text-sm leading-relaxed shadow-sm">
        <ChatMarkdownText links text={content} />
      </div>
    </div>
  );
}
