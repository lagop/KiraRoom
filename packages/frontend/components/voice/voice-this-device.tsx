"use client";

import { useEffect, useState } from "react";
import { getCurrentUser } from "@/lib/utils";
import { useSalonDateLocale } from "@/lib/salon-money";
import { useTranslations } from "@/lib/use-translation";
import { listMicrophones, micSupported } from "@/lib/voice/mic";
import {
  DEFAULT_VOICE_PREFERENCES,
  readVoicePreferences,
  saveVoicePreferences,
  type VoicePreferences,
} from "@/lib/voice/preferences";
import { speak, speechSupported } from "@/lib/voice/speak";

const card = "bg-white rounded-xl border border-gray-200 p-6 space-y-4";
const secondary =
  "min-h-[44px] px-4 text-sm font-medium rounded-lg border border-gray-300 text-gray-800 hover:bg-gray-50 disabled:opacity-50";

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
          <WakePhrase />
        </>
      )}
    </section>
  );
}

/** «Oye Kira»: nothing to set up, it is switched on in the Copilot. */
function WakePhrase() {
  const t = useTranslations();
  return (
    <div className="border-t border-gray-200 pt-4 space-y-2">
      <h3 className="text-sm font-semibold text-gray-900">{t("voice.wake.title")}</h3>
      <p className="text-sm text-gray-600">{t("voice.wake.body")}</p>
      <p className="text-sm text-gray-600">{t("voice.wake.privacy")}</p>
      <p className="text-sm text-gray-700">{t("voice.wake.howToUse")}</p>
    </div>
  );
}
