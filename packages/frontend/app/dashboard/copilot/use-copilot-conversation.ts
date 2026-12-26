"use client";

/**
 * P2A-staff-copilot: polling-based conversation hook.
 *
 * Messages go to POST /assistant/messages with the conversation's id (the
 * per-conversation POST it used to call does not exist: every message was
 * a 404). The panel polls the conversation's messages every 1.5 s while the user is
 * waiting for the assistant to finish; on a settled reply
 * (lastRole === 'assistant' and no pendingApprovals) the polling
 * stops. We don't use SSE/WebSocket in sprint 12 — polling is
 * cheap and the typical reply is sub-second.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import apiClient, {
  AssistantMessage,
  AssistantConversation,
  AssistantSendResponse,
  SendAssistantMessageDto,
} from "@/lib/api";
import { getCurrentUser } from "@/lib/utils";
import { useTranslations } from "@/lib/use-translation";
import type { PageContext } from "@kira/shared";

export interface ChatState {
  conversation: AssistantConversation | null;
  messages: AssistantMessage[];
  loading: boolean;
  sending: boolean;
  error: string | null;
}

const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 60_000;

/**
 * `pageContext`: the screen the panel is open on (the «?» panel), sent with
 * each question as a hint; the /dashboard/copilot page sends none.
 */
export function useCopilotConversation(pageContext?: PageContext | null) {
  const pageContextRef = useRef(pageContext);
  pageContextRef.current = pageContext;
  // useTranslations() gives a new t on every render: the callbacks below
  // read it from here so they do not change (and refetch) with it.
  const t = useTranslations();
  const tRef = useRef(t);
  tRef.current = t;
  const user = getCurrentUser();
  const tenantId: string = user?.tenantId ?? '';
  const [state, setState] = useState<ChatState>({
    conversation: null,
    messages: [],
    loading: true,
    sending: false,
    error: null,
  });
  const [tier, setTier] = useState<'free' | 'pro' | 'premium' | null>(null);
  // B12: earlier conversations, to go back to one ("Nueva conversación"
  // used to leave no way back).
  const [conversations, setConversations] = useState<AssistantConversation[]>([]);
  const [costCapReached, setCostCapReached] = useState(false);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollDeadline = useRef<number>(0);

  const stopPolling = useCallback(() => {
    if (pollTimer.current) {
      clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  }, []);

  const fetchMessages = useCallback(
    async (conversationId: string) => {
      try {
        const messages = await apiClient.listAssistantMessages(
          conversationId,
        );
        setState((s) => ({ ...s, messages, loading: false }));
      } catch (err) {
        stopPolling();
        setState((s) => ({
          ...s,
          error: (err as Error)?.message ?? tRef.current("common.error"),
          loading: false,
        }));
      }
    },
    [stopPolling],
  );

  /**
   * Poll until the latest message is an assistant reply AND there
   * are no pending approvals. Stops early if the deadline (60 s) is
   * reached — the LLM might be slow but the user shouldn't wait
   * forever.
   */
  const startPolling = useCallback(
    (conversationId: string) => {
      stopPolling();
      pollDeadline.current = Date.now() + POLL_TIMEOUT_MS;
      pollTimer.current = setInterval(async () => {
        if (Date.now() > pollDeadline.current) {
          stopPolling();
          return;
        }
        await fetchMessages(conversationId);
      }, POLL_INTERVAL_MS);
    },
    [fetchMessages, stopPolling],
  );

  // The hook reads `state.messages` from the closure; we also keep a
  // ref so the polling callback can inspect the latest settled state
  // without re-creating the interval on every render.
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    stopPolling();
  }, [stopPolling]);

  const bootstrap = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      // P2A-staff-copilot-sprint15: load the tenant's effective tier
      // first so the panel can render the upgrade prompt before any
      // other call. Failures here are non-fatal (we still try to
      // bootstrap the conversation and surface the error there).
      try {
        const t = await apiClient.getAssistantTier();
        setTier(t.tier);
      } catch {
        // M11: a failed lookup is not "not in your plan" (a salon that
        // pays was shown the upgrade notice). The server still checks the
        // plan on every message.
        setTier(null);
      }

      // P2A-staff-copilot-sprint12: one persistent thread per
      // (user, tenant) for now. Sprint 14+ supports multiple panels
      // per user via `sessionId`.
      const list = await apiClient.listAssistantConversations();
      setConversations(list);
      let convo: AssistantConversation;
      if (list.length > 0) {
        convo = list[0];
      } else {
        convo = await apiClient.createAssistantConversation({});
      }
      setState((s) => ({ ...s, conversation: convo }));
      await fetchMessages(convo.id);
    } catch (err) {
      setState((s) => ({
        ...s,
        error: (err as Error)?.message ?? tRef.current("common.error"),
        loading: false,
      }));
    }
  }, [fetchMessages]);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  /**
   * Send a user message. The backend returns the assistant's
   * immediate response (with `toolsExecuted` etc.) and we
   * optimistically append the user message + the reply to the local
   * list. The polling loop catches any further tool calls. Returns the
   * reply, or null when there is none (the error is in the state).
   */
  const send = useCallback(
    async (content: string, opts: { voiceOrderId?: string } = {}): Promise<AssistantSendResponse | null> => {
      const trimmed = content.trim();
      if (!trimmed) return null;
      if (costCapReached) {
        setState((s) => ({ ...s, error: tRef.current("copilot.monthlyLimit") }));
        return null;
      }
      if (!state.conversation) {
        setState((s) => ({ ...s, error: tRef.current("copilot.not_ready") }));
        return null;
      }
      setState((s) => ({ ...s, sending: true, error: null }));
      // Optimistic user message so the UI feels instant.
      const optimisticUser: AssistantMessage = {
        id: `tmp-${Date.now()}`,
        conversationId: state.conversation.id,
        role: "user",
        content: trimmed,
        createdAt: new Date().toISOString(),
      };
      setState((s) => ({
        ...s,
        messages: [...s.messages, optimisticUser],
      }));
      try {
        const screen = pageContextRef.current;
        const dto: SendAssistantMessageDto = {
          content: trimmed,
          ...(screen ? { pageContext: screen } : {}),
          ...(opts.voiceOrderId ? { voiceOrderId: opts.voiceOrderId } : {}),
        };
        const reply: AssistantSendResponse =
          await apiClient.sendAssistantMessage(state.conversation.id, dto);
        if ((reply as any).costCapReached) {
          setCostCapReached(true);
        }
        if (reply.conversation) {
          const updated = reply.conversation;
          setConversations((list) =>
            list.some((c) => c.id === updated.id)
              ? list.map((c) => (c.id === updated.id ? updated : c))
              : [updated, ...list],
          );
        }
        setState((s) => ({
          ...s,
          sending: false,
          conversation: reply.conversation ?? s.conversation,
          // Keep the question on screen: the next refetch replaces the
          // whole list with the stored messages (the question was dropped
          // here and only came back if that refetch worked).
          messages: [...s.messages, reply.message],
        }));
        // If the reply references further tool calls, keep polling.
        if (reply.toolsExecuted.length > 0 || reply.pendingApprovals.length > 0) {
          startPolling(reply.conversation.id);
        } else {
          // A small extra poll to catch any straggling tool calls.
          startPolling(reply.conversation.id);
          setTimeout(() => stopPolling(), 2500);
        }
        return reply;
      } catch (err) {
        setState((s) => ({
          ...s,
          sending: false,
          error: (err as Error)?.message ?? "Error sending",
          messages: s.messages.filter((m) => m.id !== optimisticUser.id),
        }));
        return null;
      }
    },
    [state.conversation, startPolling, stopPolling, costCapReached],
  );

  /** Refetch the open conversation (after an action is approved). */
  const refresh = useCallback(() => {
    const id = stateRef.current.conversation?.id;
    if (id) void fetchMessages(id);
  }, [fetchMessages]);

  /** Open an earlier conversation (B12). */
  const openConversation = useCallback(
    async (id: string) => {
      const convo = conversations.find((c) => c.id === id);
      if (!convo) return;
      stopPolling();
      setState({ conversation: convo, messages: [], loading: true, sending: false, error: null });
      await fetchMessages(convo.id);
    },
    [conversations, fetchMessages, stopPolling],
  );

  const clear = useCallback(async () => {
    try {
      // A new, empty thread: without `fresh` the server returns the
      // existing one and the old messages came back on the next reply.
      // The one left stays in the history.
      stopPolling();
      const fresh = await apiClient.createAssistantConversation({ fresh: true });
      setConversations((list) => [fresh, ...list.filter((c) => c.id !== fresh.id)]);
      setState({
        conversation: fresh,
        messages: [],
        loading: false,
        sending: false,
        error: null,
      });
    } catch (err) {
      setState((s) => ({ ...s, error: (err as Error)?.message ?? tRef.current("common.error") }));
    }
  }, [stopPolling]);

  return { state, send, clear, refresh, openConversation, conversations, tenantId, tier, costCapReached };
}
