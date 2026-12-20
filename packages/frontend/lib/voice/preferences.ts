import { WAKE_SAMPLES_NEEDED, type WakeProfile } from "./wake-word";

/**
 * How this person uses voice on this device. Kept in the browser and
 * nowhere else: the taught «Oye Kira» is a sketch of a voice, and it has no
 * reason to leave the phone it was taught on.
 */
export interface VoicePreferences {
  /** Which replies are read aloud: those to a spoken order, all, or none. */
  readAloud: "voice" | "always" | "never";
  /** «Oye Kira». Off until the person teaches it and turns it on. */
  handsFree: boolean;
  /** The microphone chosen, by its id in this browser; null = the device's own choice. */
  micId: string | null;
  wake: WakeProfile | null;
}

export const DEFAULT_VOICE_PREFERENCES: VoicePreferences = { readAloud: "voice", handsFree: false, micId: null, wake: null };

/** Fired on the window when they change, so an open panel follows the settings page. */
export const VOICE_PREFERENCES_EVENT = "kira:voice-preferences";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const keyOf = (userId: string) => `kira_voice:${userId}`;
const browserStore = (): Store | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null; // storage blocked
  }
};

function wakeOf(value: unknown): WakeProfile | null {
  const p = value as WakeProfile | null;
  const ok =
    !!p &&
    p.version === 1 &&
    typeof p.threshold === "number" &&
    Array.isArray(p.samples) &&
    p.samples.length >= WAKE_SAMPLES_NEEDED &&
    p.samples.every((s) => Array.isArray(s) && s.length > 0 && s.every((row) => Array.isArray(row)));
  return ok ? p : null;
}

export function readVoicePreferences(userId: string, store: Store | null = browserStore()): VoicePreferences {
  if (!store || !userId) return DEFAULT_VOICE_PREFERENCES;
  try {
    const saved = JSON.parse(store.getItem(keyOf(userId)) ?? "null") as Partial<VoicePreferences> | null;
    if (!saved || typeof saved !== "object") return DEFAULT_VOICE_PREFERENCES;
    const wake = wakeOf(saved.wake);
    return {
      readAloud: saved.readAloud === "always" || saved.readAloud === "never" ? saved.readAloud : "voice",
      handsFree: saved.handsFree === true && wake !== null,
      micId: typeof saved.micId === "string" && saved.micId ? saved.micId : null,
      wake,
    };
  } catch {
    return DEFAULT_VOICE_PREFERENCES;
  }
}

/** False when the browser would not keep it (full, or private mode). */
export function saveVoicePreferences(userId: string, next: VoicePreferences, store: Store | null = browserStore()): boolean {
  if (!store || !userId) return false;
  try {
    store.setItem(keyOf(userId), JSON.stringify(next));
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new Event(VOICE_PREFERENCES_EVENT));
    }
    return true;
  } catch {
    return false;
  }
}
