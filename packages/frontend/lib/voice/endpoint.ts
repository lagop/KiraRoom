import { VOICE_SAMPLE_RATE, levelDb } from "./audio";

/**
 * Knows when the person has finished talking, so nobody has to touch the
 * screen to send an order.
 *
 * Speech is what rises above the room's own noise. The room is followed all
 * the time: with a hairdryer on, its level becomes the floor and the voice
 * still has to rise above it.
 */
export interface EndpointOptions {
  /** Silence after speech that ends the order. */
  endSilenceMs?: number;
  /** Nobody spoke: give up. */
  noSpeechMs?: number;
  /** The longest order. */
  maxMs?: number;
  /** dB above the room's noise that count as a voice. */
  marginDb?: number;
}

export type EndpointState = "waiting" | "speaking" | "ended" | "no_speech" | "too_long";

const FRAME_MS = 20;
const FRAME = (VOICE_SAMPLE_RATE * FRAME_MS) / 1000;
/** Shorter bursts are scissors, a door or a knock. */
const MIN_SPEECH_MS = 160;
const QUIETEST_VOICE_DB = -55;
/** Many microphones send plain zeros between words: that is not how quiet the room is. */
const QUIETEST_ROOM_DB = -65;
/** This far below the loudest of the sentence it is no longer the voice, whatever the room. */
const BELOW_PEAK_DB = 28;

export class EndpointDetector {
  private readonly endSilenceMs: number;
  private readonly noSpeechMs: number;
  private readonly maxMs: number;
  private readonly marginDb: number;
  private floor: number | null;
  private peak = -100;
  private elapsed = 0;
  private voiced = 0;
  private silence = 0;
  private rest = new Float32Array(0);
  state: EndpointState = "waiting";

  /** `floorDb`: the room's noise when it is already known (hands-free listens all the time). */
  constructor(options: EndpointOptions = {}, floorDb: number | null = null) {
    this.endSilenceMs = options.endSilenceMs ?? 1100;
    this.noSpeechMs = options.noSpeechMs ?? 6000;
    this.maxMs = options.maxMs ?? 30_000;
    this.marginDb = options.marginDb ?? 9;
    this.floor = floorDb === null ? null : Math.max(QUIETEST_ROOM_DB, floorDb);
  }

  get floorDb(): number | null {
    return this.floor;
  }

  push(samples: Float32Array): EndpointState {
    const all = new Float32Array(this.rest.length + samples.length);
    all.set(this.rest);
    all.set(samples, this.rest.length);
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) this.frame(levelDb(all.subarray(at, at + FRAME)));
    this.rest = all.slice(at);
    return this.state;
  }

  private frame(db: number): void {
    if (this.state !== "waiting" && this.state !== "speaking") return;
    this.elapsed += FRAME_MS;
    if (this.floor === null) this.floor = Math.max(QUIETEST_ROOM_DB, Math.min(db, -35));
    const voice = db > Math.max(this.floor + this.marginDb, QUIETEST_VOICE_DB, this.peak - BELOW_PEAK_DB);
    // The floor falls at once and rises slowly, so a sentence does not become
    // the room's noise but a hairdryer switched on does within seconds.
    if (db < this.floor) this.floor = Math.max(QUIETEST_ROOM_DB, this.floor + (db - this.floor) * 0.3);
    else this.floor += Math.min(0.05, (db - this.floor) * 0.01);

    if (voice) this.peak = Math.max(this.peak, db);
    if (this.state === "waiting") {
      this.voiced = voice ? this.voiced + FRAME_MS : Math.max(0, this.voiced - FRAME_MS);
      if (this.voiced >= MIN_SPEECH_MS) this.state = "speaking";
      else if (this.elapsed >= this.noSpeechMs) this.state = "no_speech";
      return;
    }
    this.silence = voice ? 0 : this.silence + FRAME_MS;
    if (this.silence >= this.endSilenceMs) this.state = "ended";
    else if (this.elapsed >= this.maxMs) this.state = "too_long";
  }
}
