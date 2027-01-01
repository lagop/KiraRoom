import { VOICE_AUDIO_RATE } from "@kira/shared";

export type WavProblem = "invalid" | "too_short" | "too_long";

/** Under this there is no word in it: a tap by mistake. */
const MIN_SECONDS = 0.3;

/**
 * Reads the length of a recording from its bytes, never from what the
 * browser says: it is what the order costs. Only the one format the panel
 * sends is taken (16-bit mono WAV at 16 kHz); anything else never reaches
 * the provider.
 */
export function readWav(audio: Buffer, maxSeconds: number): { ok: true; ms: number } | { ok: false; problem: WavProblem } {
  const invalid = { ok: false, problem: "invalid" } as const;
  if (audio.length < 44 || audio.toString("latin1", 0, 4) !== "RIFF" || audio.toString("latin1", 8, 12) !== "WAVE") return invalid;
  let formatSeen = false;
  let at = 12;
  while (at + 8 <= audio.length) {
    const id = audio.toString("latin1", at, at + 4);
    const size = audio.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > audio.length) return invalid;
      const pcm = audio.readUInt16LE(body) === 1;
      const mono = audio.readUInt16LE(body + 2) === 1;
      const rate = audio.readUInt32LE(body + 4) === VOICE_AUDIO_RATE;
      const bits = audio.readUInt16LE(body + 14) === 16;
      if (!pcm || !mono || !rate || !bits) return invalid;
      formatSeen = true;
    } else if (id === "data") {
      if (!formatSeen) return invalid;
      // What is really there, whatever the header claims.
      const bytes = audio.length - body;
      if (size > bytes) return invalid;
      const seconds = bytes / 2 / VOICE_AUDIO_RATE;
      if (seconds < MIN_SECONDS) return { ok: false, problem: "too_short" };
      // Half a second of grace: the browser cuts by blocks.
      if (seconds > maxSeconds + 0.5) return { ok: false, problem: "too_long" };
      return { ok: true, ms: Math.round(seconds * 1000) };
    }
    at = body + size + (size % 2);
  }
  return invalid;
}
