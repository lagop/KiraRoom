/**
 * How this person uses voice on this device. Kept in the browser and
 * nowhere else.
 */
export interface VoicePreferences {
  /** Which replies are read aloud: those to a spoken order, all, or none. */
  readAloud: "voice" | "always" | "never";
  /** «Oye Kira» was left on. */
  handsFree: boolean;
  /** The microphone chosen, by its id in this browser; null = the device's own choice. */
  micId: string | null;
}

export const DEFAULT_VOICE_PREFERENCES: VoicePreferences = { readAloud: "voice", handsFree: false, micId: null };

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

export function readVoicePreferences(userId: string, store: Store | null = browserStore()): VoicePreferences {
  if (!store || !userId) return DEFAULT_VOICE_PREFERENCES;
  try {
    const saved = JSON.parse(store.getItem(keyOf(userId)) ?? "null") as Partial<VoicePreferences> | null;
    if (!saved || typeof saved !== "object") return DEFAULT_VOICE_PREFERENCES;
    return {
      readAloud: saved.readAloud === "always" || saved.readAloud === "never" ? saved.readAloud : "voice",
      handsFree: saved.handsFree === true,
      micId: typeof saved.micId === "string" && saved.micId ? saved.micId : null,
    };
  } catch {
    return DEFAULT_VOICE_PREFERENCES;
  }
}

/**
 * False when the browser would not keep it (full, or private mode). Saving
 * also drops what earlier versions kept (a taught «Oye Kira»).
 */
export function saveVoicePreferences(userId: string, next: VoicePreferences, store: Store | null = browserStore()): boolean {
  if (!store || !userId) return false;
  try {
    const { readAloud, handsFree, micId } = next;
    store.setItem(keyOf(userId), JSON.stringify({ readAloud, handsFree, micId }));
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new Event(VOICE_PREFERENCES_EVENT));
    }
    return true;
  } catch {
    return false;
  }
}
