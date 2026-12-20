"use client";

import Link from "next/link";
import { Ear, Loader2, Mic, Square, Volume2, X } from "lucide-react";
import { useTranslations } from "@/lib/use-translation";
import type { VoiceCopilot } from "./use-voice-copilot";

/** The microphone next to the send button: one tap to talk, another to finish. */
export function VoiceButton({ voice, compact, disabled }: { voice: VoiceCopilot; compact: boolean; disabled: boolean }) {
  const t = useTranslations();
  if (!voice.available) return null;
  const recording = voice.phase === "listening";
  const busy = voice.phase === "thinking" || voice.phase === "opening";
  const label = recording ? t("voice.button.finish") : t("voice.button.talk");
  return (
    <button
      type="button"
      onClick={voice.tap}
      disabled={busy || (disabled && !recording)}
      aria-label={label}
      title={label}
      aria-pressed={recording}
      className={`${compact ? "h-11 w-11" : "h-9 w-9"} flex items-center justify-center rounded-lg shrink-0 border disabled:opacity-50 ${
        recording ? "bg-red-600 border-red-600 text-white" : "bg-white border-purple-300 text-purple-700 hover:bg-purple-50"
      }`}
    >
      {busy ? (
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
      ) : recording ? (
        <Square className="w-4 h-4 fill-current" aria-hidden="true" />
      ) : (
        <Mic className="w-5 h-5" aria-hidden="true" />
      )}
    </button>
  );
}

/** Above the input: what Kira is doing, hands-free, and the month's orders when few are left. */
export function VoiceBar({ voice }: { voice: VoiceCopilot }) {
  const t = useTranslations();
  const { phase, preferences, status } = voice;
  const settings = (
    <Link
      href="/dashboard/settings/copiloto-voz"
      className="inline-flex min-h-[44px] items-center px-1 text-sm text-purple-700 underline"
    >
      {t("voice.button.settings")}
    </Link>
  );
  // Without the add-on, the replies can still be read aloud: the way to it.
  if (status?.access === "no_addon") return <div className="mb-1">{settings}</div>;
  if (!voice.available) return null;
  const usage = status?.usage;
  const active = phase !== "off";
  const spent = usage && usage.remaining === 0;
  const low = usage && !spent && usage.warn && usage.packRemaining === 0;

  return (
    <div className="mb-2 space-y-2">
      {/* Always there, so a screen reader hears each change. */}
      <p role="status" className={voice.notice && !active ? "text-sm text-amber-800" : "sr-only"}>
        {voice.notice ?? (active ? t(`voice.phase.${phase}`) : "")}
      </p>
      {active && (
        <div className="flex items-center gap-3 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2">
          {phase === "speaking" ? (
            <Volume2 className="w-5 h-5 text-purple-700 shrink-0" aria-hidden="true" />
          ) : phase === "armed" ? (
            <Ear className="w-5 h-5 text-purple-700 shrink-0" aria-hidden="true" />
          ) : (
            <Mic className="w-5 h-5 text-purple-700 shrink-0" aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1" aria-hidden="true">
            <p className="text-sm font-medium text-purple-900">{t(`voice.phase.${phase}`)}</p>
            {voice.notice && <p className="text-xs text-amber-800">{voice.notice}</p>}
            {(phase === "listening" || phase === "confirming") && (
              <div className="mt-1 h-1 rounded bg-purple-200 overflow-hidden">
                <div className="h-full bg-purple-600" style={{ width: `${Math.round(voice.level * 100)}%` }} />
              </div>
            )}
          </div>
          {phase !== "armed" && (
            <button
              type="button"
              onClick={voice.cancel}
              aria-label={t("voice.button.cancel")}
              title={t("voice.button.cancel")}
              className="h-11 w-11 -my-1.5 -mr-2 flex items-center justify-center text-purple-800 hover:bg-purple-100 rounded-lg shrink-0"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {(phase === "off" || phase === "armed") && (
        <div className="flex flex-wrap items-center gap-x-3">
      {preferences.wake && (
        <button
          type="button"
          role="switch"
          aria-checked={phase === "armed"}
          onClick={voice.toggleHandsFree}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 hover:bg-gray-50"
        >
          <Ear className="w-4 h-4" aria-hidden="true" />
          {phase === "armed" ? t("voice.button.handsFreeOff") : t("voice.button.handsFreeOn")}
        </button>
      )}
          {settings}
        </div>
      )}
      {usage && (spent || low) && (
        <p className="text-xs text-amber-800">
          {spent ? t("voice.usage.spent") : t("voice.usage.low", { left: usage.remaining })}{" "}
          <Link href="/dashboard/settings/copiloto-voz" className="underline">
            {t("voice.usage.see")}
          </Link>
        </p>
      )}
    </div>
  );
}
