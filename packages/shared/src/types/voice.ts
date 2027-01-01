/**
 * «Copiloto por voz»: what the server, the panel and the test page
 * (tools/voice-lab) must agree on. No audio and no network here.
 */

/** Voice orders the add-on includes each month, per salon. */
export const VOICE_ORDERS_PER_MONTH = 2000;
/** The bono: more orders, bought once, with no expiry. */
export const VOICE_PACK_ORDERS = 1000;
export const VOICE_PACK_PRICE_CENTS = 900;
/** From this share of the month's orders the panel says so. */
export const VOICE_WARN_SHARE = 0.8;
/** The longest order, and the longest spoken answer to a card, in seconds. */
export const VOICE_ORDER_MAX_SECONDS = 30;
export const VOICE_DECISION_MAX_SECONDS = 10;
/** Audio is always 16-bit mono WAV at this rate. */
export const VOICE_AUDIO_RATE = 16_000;
export const VOICE_ADDON_KEY = 'copilot_voice';
export const WAKE_PHRASE = 'Oye Kira';

/** Where an order came from. */
export const VOICE_SOURCES = ['tap', 'wake', 'siri'] as const;
export type VoiceSource = (typeof VOICE_SOURCES)[number];

/** Lower case, no accents, no punctuation: what was said, however it was written down. */
export function plainSpeech(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** How the transcribers write «Oye Kira». «Oye, mira» is not here: people say it all day. */
const WAKE_START = /^(?:(?:oye|oie|olle|hoye|oy|hoy|hey|ey|eh|ok|hola)\s+)?(?:kira|quira|kyra|kirah|chira|cira)$/;

/**
 * The order without «Oye Kira» in front; null when it does not start with
 * the phrase, and so was not for Kira (the local detector is only a first
 * filter). Empty when nothing came after it.
 */
export function stripWakePhrase(text: string): string | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  for (const count of [1, 2]) {
    if (words.length < count) break;
    if (WAKE_START.test(plainSpeech(words.slice(0, count).join(' ')))) {
      const rest = words.slice(count).join(' ').replace(/^[\s,.;:!?-]+/, '');
      return rest.replace(/[\p{L}\p{N}]/u, (first) => first.toUpperCase());
    }
  }
  return null;
}

export type SpokenDecision = 'approve' | 'reject' | 'unclear';

/** Longer than this it is a conversation, not an answer to the card. */
const DECISION_MAX_WORDS = 7;

/**
 * The answer to «¿lo confirmo?». Approving takes the word itself
 * («sí, confirma», «confírmala»): a loose «sí» or «vale» is heard all day
 * in a salon. Any «no» wins, and «cancela» alone is unclear: it may be the
 * card or the appointment.
 */
export function parseSpokenDecision(text: string): SpokenDecision {
  const said = plainSpeech(stripWakePhrase(text) ?? text);
  const words = said.split(' ').filter(Boolean);
  if (words.length === 0 || words.length > DECISION_MAX_WORDS) return 'unclear';
  if (words.some((w) => ['no', 'nada', 'tampoco'].includes(w))) return 'reject';
  if (/\b(dejalo|dejala|olvidalo|olvidala|rechaza|rechazalo|rechazala|rechazar|descartalo|descartala)\b/.test(said)) return 'reject';
  if (/\b(espera|cancel\w*|cambia\w*|pero|mejor)\b/.test(said)) return 'unclear';
  if (/\b(confirm(?:a|o|ar|alo|ala|ado|ada|adlo|adla|amos|emos|ela|elo))\b/.test(said)) return 'approve';
  return 'unclear';
}

// ---- What /voice answers with ----

export interface VoiceUsagePublic {
  monthly: number;
  used: number;
  packRemaining: number;
  remaining: number;
  warn: boolean;
  /** "YYYY-MM-DD" */
  resetsOn: string;
  pack: { orders: number; priceCents: number } | null;
}

export interface VoiceStatus {
  access: 'ready' | 'off' | 'not_in_plan' | 'no_addon';
  usage: VoiceUsagePublic | null;
  canBuyPack: boolean;
}

export interface VoiceOrderResult {
  /** Null when nothing was said or it was not for Kira: nothing to send. */
  orderId: string | null;
  text: string;
  /** False when «Oye Kira» was asked for and did not come. */
  forKira: boolean;
  usage: VoiceUsagePublic;
}

export interface VoiceDecisionResult {
  decision: SpokenDecision;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'executed';
  /** What to say; null while it is still unclear. */
  message: string | null;
}

export interface VoiceKeyPublic {
  id: string;
  name: string;
  /** The key's last characters. */
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
}
