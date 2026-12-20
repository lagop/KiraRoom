"use client";

import { useEffect, useRef, useState } from "react";
import { getCurrentUser } from "@/lib/utils";
import { useSalonDateLocale } from "@/lib/salon-money";
import { useTranslations } from "@/lib/use-translation";
import { AudioHistory, joinSamples } from "@/lib/voice/audio";
import { EndpointDetector } from "@/lib/voice/endpoint";
import { listMicrophones, MicError, Microphone, micSupported } from "@/lib/voice/mic";
import {
  DEFAULT_VOICE_PREFERENCES,
  readVoicePreferences,
  saveVoicePreferences,
  type VoicePreferences,
} from "@/lib/voice/preferences";
import { speak, speechSupported } from "@/lib/voice/speak";
import { playTone } from "@/lib/voice/tone";
import { buildWakeProfile, outlierTake, sampleProblem, WAKE_SAMPLES_NEEDED } from "@/lib/voice/wake-word";

const card = "bg-white rounded-xl border border-gray-200 p-6 space-y-4";
const secondary =
  "min-h-[44px] px-4 text-sm font-medium rounded-lg border border-gray-300 text-gray-800 hover:bg-gray-50 disabled:opacity-50";
const primary = "min-h-[44px] px-4 text-sm font-medium rounded-lg bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-50";

/**
 * How this phone or computer speaks and listens. Saved in this browser only
 * (lib/voice/preferences.ts). `canTalk` false (no add-on): only reading the
 * replies aloud, which is free.
 */
export function VoiceThisDevice({ canTalk }: { canTalk: boolean }) {
  const t = useTranslations();
  const locale = useSalonDateLocale();
  const [userId, setUserId] = useState("");
  const [prefs, setPrefs] = useState<VoicePreferences>(DEFAULT_VOICE_PREFERENCES);
  const [canHear, setCanHear] = useState(false);
  const [canSpeak, setCanSpeak] = useState(false);
  const [mics, setMics] = useState<Array<{ id: string; label: string }>>([]);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const id = getCurrentUser()?.id ?? "";
    setUserId(id);
    setPrefs(readVoicePreferences(id));
    setCanHear(micSupported());
    setCanSpeak(speechSupported());
    void listMicrophones().then(setMics);
  }, []);

  const save = (next: VoicePreferences) => {
    setPrefs(next);
    setNote(saveVoicePreferences(userId, next) ? null : t("voice.device.notSaved"));
  };

  return (
    <section className={card}>
      <div>
        <h2 className="text-lg font-semibold text-gray-900">{t("voice.device.title")}</h2>
        <p className="text-sm text-gray-600">{t("voice.device.body")}</p>
      </div>
      {note && (
        <p role="alert" className="text-sm text-red-700">
          {note}
        </p>
      )}

      {canSpeak ? (
        <fieldset>
          <legend className="text-sm font-semibold text-gray-900 mb-1">{t("voice.device.readAloud")}</legend>
          {(canTalk ? (["voice", "always", "never"] as const) : (["always", "never"] as const)).map((value) => (
            <label key={value} className="flex min-h-[44px] items-center gap-3 cursor-pointer text-sm text-gray-700">
              <input
                type="radio"
                name="read-aloud"
                className="h-4 w-4 text-purple-600 focus:ring-purple-500"
                checked={prefs.readAloud === value || (!canTalk && value === "never" && prefs.readAloud === "voice")}
                onChange={() => save({ ...prefs, readAloud: value })}
              />
              {t(`voice.device.read_${value}`)}
            </label>
          ))}
          <button type="button" className={secondary} onClick={() => void speak(t("voice.device.sampleSentence"), locale)}>
            {t("voice.device.hearSample")}
          </button>
        </fieldset>
      ) : (
        <p className="text-sm text-gray-700">{t("voice.device.cannotSpeak")}</p>
      )}

      {canTalk && !canHear && <p className="text-sm text-amber-800">{t("voice.mic.unsupported")}</p>}
      {canTalk && canHear && (
        <>
          {mics.length > 1 && (
            <label className="block text-sm">
              <span className="block font-semibold text-gray-900 mb-1">{t("voice.device.microphone")}</span>
              <select
                value={prefs.micId ?? ""}
                onChange={(e) => save({ ...prefs, micId: e.target.value || null })}
                className="w-full min-h-[44px] border border-gray-300 rounded-lg px-3 bg-white"
              >
                <option value="">{t("voice.device.defaultMicrophone")}</option>
                {mics.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <WakePhrase
            prefs={prefs}
            onSave={save}
            onMicOpen={() => void listMicrophones().then(setMics)}
          />
        </>
      )}
    </section>
  );
}

/** Teaching «Oye Kira»: four recordings that never leave the device. */
function WakePhrase({
  prefs,
  onSave,
  onMicOpen,
}: {
  prefs: VoicePreferences;
  onSave: (next: VoicePreferences) => void;
  onMicOpen: () => void;
}) {
  const t = useTranslations();
  const [teaching, setTeaching] = useState(false);
  const [done, setDone] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRef.current?.(), []);

  const teach = async () => {
    setTeaching(true);
    setDone(0);
    setMessage(t("voice.wake.say"));
    const taken: Float32Array[] = [];
    let mic: Microphone | null = null;
    let over = false;
    let chunks: Float32Array[] = [];
    let end = new EndpointDetector({ noSpeechMs: 12_000, endSilenceMs: 700, maxMs: 4_000 });
    const finish = (text: string | null) => {
      over = true;
      mic?.close();
      stopRef.current = null;
      setTeaching(false);
      setMessage(text);
    };
    stopRef.current = () => finish(null);

    const history = new AudioHistory(1);
    const hear = (samples: Float32Array) => {
      if (over) return;
      if (chunks.length === 0) chunks.push(history.last(0.3));
      history.push(samples);
      chunks.push(samples);
      const state = end.push(samples);
      if (state === "waiting" || state === "speaking") return;
      const audio = joinSamples(chunks);
      const floor = end.floorDb;
      chunks = [];
      end = new EndpointDetector({ noSpeechMs: 12_000, endSilenceMs: 700, maxMs: 4_000 }, floor);
      if (state === "no_speech") return finish(t("voice.wake.nothing"));
      const problem = sampleProblem(audio);
      if (problem) {
        playTone("error");
        return setMessage(t(`voice.wake.${problem}`));
      }
      taken.push(audio);
      const odd = taken.length >= WAKE_SAMPLES_NEEDED ? outlierTake(taken) : null;
      if (odd !== null) taken.splice(odd, 1);
      setDone(taken.length);
      if (odd !== null) {
        playTone("error");
        return setMessage(t("voice.wake.different"));
      }
      playTone("end");
      if (taken.length < WAKE_SAMPLES_NEEDED) return setMessage(t("voice.wake.again"));
      onSave({ ...prefs, wake: buildWakeProfile(taken) });
      finish(t("voice.wake.learnt"));
    };

    try {
      mic = await Microphone.open({ deviceId: prefs.micId, onSamples: hear, onLost: () => finish(t("voice.notice.mic_lost")) });
      if (over) return mic.close();
      onMicOpen();
    } catch (error) {
      finish(t(`voice.mic.${error instanceof MicError ? error.problem : "failed"}`));
    }
  };

  return (
    <div className="border-t border-gray-200 pt-4 space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-gray-900">{t("voice.wake.title")}</h3>
        <p className="text-sm text-gray-600">{t("voice.wake.body")}</p>
        <p className="text-sm text-gray-600 mt-2">{t("voice.wake.privacy")}</p>
      </div>
      <p role="status" className={message ? "text-sm text-gray-900" : "sr-only"}>
        {message}
        {teaching && ` (${t("voice.wake.progress", { done, total: WAKE_SAMPLES_NEEDED })})`}
      </p>
      <div className="flex flex-wrap gap-2">
        {teaching ? (
          <button type="button" className={secondary} onClick={() => stopRef.current?.()}>
            {t("voice.button.cancel")}
          </button>
        ) : (
          <button type="button" className={prefs.wake ? secondary : primary} onClick={() => void teach()}>
            {prefs.wake ? t("voice.wake.teachAgain") : t("voice.wake.teach")}
          </button>
        )}
        {prefs.wake && !teaching && (
          <button
            type="button"
            className={secondary}
            onClick={() => {
              onSave({ ...prefs, wake: null, handsFree: false });
              setMessage(t("voice.wake.forgotten"));
            }}
          >
            {t("voice.wake.forget")}
          </button>
        )}
      </div>
      {prefs.wake && !teaching && <p className="text-sm text-gray-700">{t("voice.wake.howToUse")}</p>}
    </div>
  );
}
