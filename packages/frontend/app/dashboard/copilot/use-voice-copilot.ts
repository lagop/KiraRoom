"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { VoiceStatus } from "@kira/shared";
import apiClient, { type AssistantSendResponse } from "@/lib/api";
import { supportTab } from "@/lib/auth-storage";
import { getCurrentUser } from "@/lib/utils";
import { useSalonDateLocale } from "@/lib/salon-money";
import { useTranslations } from "@/lib/use-translation";
import { Microphone, MicError, micSupported } from "@/lib/voice/mic";
import {
  DEFAULT_VOICE_PREFERENCES,
  readVoicePreferences,
  saveVoicePreferences,
  VOICE_PREFERENCES_EVENT,
  type VoicePreferences,
} from "@/lib/voice/preferences";
import { VoiceSession, type VoiceNotice, type VoicePhase } from "@/lib/voice/session";
import { speak, speechSupported, stopSpeaking, unlockSpeech } from "@/lib/voice/speak";
import { playTone, unlockTones } from "@/lib/voice/tone";
import { WakeModel } from "@/lib/voice/wake-model";

/** Served from public/voice/wake/ (scripts/copy-wake-runtime.mjs adds onnxruntime-web there). */
const WAKE_FILES = { base: "/voice/wake/" };
let wakeModel: Promise<WakeModel> | null = null;

/** Loaded the first time hands-free is switched on, then kept for the page. */
function loadWakeModel(failed: string): Promise<WakeModel> {
  wakeModel ??= WakeModel.load(WAKE_FILES).catch(() => {
    wakeModel = null;
    throw new Error(failed);
  });
  return wakeModel;
}

type Send = (content: string, opts?: { voiceOrderId?: string }) => Promise<AssistantSendResponse | null>;

export interface VoiceCopilot {
  /** Voice is on for this salon and this browser can hear. */
  available: boolean;
  status: VoiceStatus | null;
  phase: VoicePhase;
  level: number;
  /** A sentence for the person, or null. */
  notice: string | null;
  preferences: VoicePreferences;
  tap(): void;
  cancel(): void;
  toggleHandsFree(): void;
  /** The card was answered with its button. */
  cardAnswered(): void;
  /** A typed question's reply: aloud only for whoever asked for every reply. Needs no add-on. */
  readReply(text: string): void;
}

/** The voice of the Copilot's panel: the microphone, the server and the speaker put together (lib/voice/session.ts). */
export function useVoiceCopilot(send: Send, refresh: () => void): VoiceCopilot {
  const t = useTranslations();
  const locale = useSalonDateLocale();
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [supported, setSupported] = useState(false);
  const [view, setView] = useState<{ phase: VoicePhase; level: number; notice: VoiceNotice | null }>({
    phase: "off",
    level: 0,
    notice: null,
  });
  const [preferences, setPreferences] = useState<VoicePreferences>(DEFAULT_VOICE_PREFERENCES);
  const userId = useRef("");

  // The session outlives the renders: it reads what changes from here.
  const live = useRef({ send, refresh, t, preferences, locale });
  live.current = { send, refresh, t, preferences, locale };
  const session = useRef<VoiceSession | null>(null);

  useEffect(() => {
    // Support looks at the salon's Copilot; it never speaks for it.
    if (supportTab()) return;
    userId.current = getCurrentUser()?.id ?? "";
    setSupported(micSupported());
    const read = () => setPreferences(readVoicePreferences(userId.current));
    read();
    window.addEventListener(VOICE_PREFERENCES_EVENT, read);
    let alive = true;
    apiClient
      .getVoiceStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => undefined);
    return () => {
      alive = false;
      window.removeEventListener(VOICE_PREFERENCES_EVENT, read);
    };
  }, []);

  useEffect(() => {
    const voice = new VoiceSession({
      openMic: (onSamples, onLost) => Microphone.open({ deviceId: live.current.preferences.micId, onSamples, onLost }),
      order: async (wav, opts) => {
        const heard = await apiClient.sendVoiceOrder(wav, opts);
        setStatus((s) => (s ? { ...s, usage: heard.usage } : s));
        return heard;
      },
      ask: async (text, voiceOrderId) => {
        const reply = await live.current.send(text, { voiceOrderId });
        if (!reply) return null;
        return {
          text: reply.message.content,
          cards: reply.pendingApprovals.map((c) => ({ id: c.id, preview: c.preview ?? "", byVoice: c.byVoice === true })),
        };
      },
      decide: (cardId, wav) => apiClient.sendVoiceDecision(cardId, wav),
      onCardClosed: () => live.current.refresh(),
      speak: (text) => (live.current.preferences.readAloud === "never" ? Promise.resolve(false) : speak(text, live.current.locale)),
      stopSpeaking,
      tone: playTone,
      get phrases() {
        const say = live.current.t;
        return { confirm: say("voice.say.confirm"), again: say("voice.say.again"), screen: say("voice.say.screen") };
      },
      onChange: setView,
      explain: (error) =>
        error instanceof MicError
          ? { mic: error.problem }
          : { text: error instanceof Error && error.message ? error.message : live.current.t("common.error") },
    });
    session.current = voice;
    // A phone stops the microphone of a page nobody sees, and nobody should
    // be listened to by a page they cannot see.
    const hide = () => document.visibilityState === "hidden" && voice.stop();
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      voice.stop();
      session.current = null;
    };
  }, []);

  // Hands-free with the screen off hears nothing: it stays on meanwhile.
  const listening = view.phase !== "off";
  const handsFreeOn = listening && preferences.handsFree;
  useEffect(() => {
    if (!handsFreeOn || !("wakeLock" in navigator)) return;
    let lock: { release(): Promise<void> } | null = null;
    let over = false;
    (navigator as any).wakeLock
      .request("screen")
      .then((l: { release(): Promise<void> }) => (over ? void l.release() : (lock = l)))
      .catch(() => undefined);
    return () => {
      over = true;
      void lock?.release().catch(() => undefined);
    };
  }, [handsFreeOn]);

  const tap = useCallback(() => {
    unlockSpeech();
    unlockTones();
    void session.current?.tap();
  }, []);
  const cancel = useCallback(() => session.current?.cancel(), []);
  const cardAnswered = useCallback(() => session.current?.cardAnswered(), []);
  const readReply = useCallback((text: string) => {
    const { preferences: mine, locale: salonLocale } = live.current;
    if (mine.readAloud === "always" && speechSupported()) void speak(text, salonLocale);
  }, []);

  const toggleHandsFree = useCallback(() => {
    const current = live.current.preferences;
    unlockSpeech();
    unlockTones();
    const on = !current.handsFree || view.phase === "off";
    saveVoicePreferences(userId.current, { ...current, handsFree: on });
    setPreferences({ ...current, handsFree: on });
    if (on) void session.current?.startHandsFree(() => loadWakeModel(live.current.t("voice.wake.loadFailed")));
    else session.current?.stop();
  }, [view.phase]);

  return {
    available: supported && status?.access === "ready",
    status,
    phase: view.phase,
    level: view.level,
    notice: noticeText(view.notice, t),
    preferences,
    tap,
    cancel,
    toggleHandsFree,
    cardAnswered,
    readReply,
  };
}

function noticeText(notice: VoiceNotice | null, t: (key: string) => string): string | null {
  if (!notice) return null;
  if (typeof notice === "string") return t(`voice.notice.${notice}`);
  return "mic" in notice ? t(`voice.mic.${notice.mic}`) : notice.text;
}
