import { AudioHistory, VOICE_SAMPLE_RATE, encodeWav, joinSamples, levelDb } from "./audio";
import { EndpointDetector, type EndpointOptions } from "./endpoint";

/** What listens for «Oye Kira» on this device (lib/voice/wake-model.ts). */
export interface WakeListener {
  /** Called when it heard the phrase; may come a few milliseconds after the audio. */
  onHit: ((hit: { score: number }) => void) | null;
  push(samples: Float32Array): void;
  /** Forgets what was heard. */
  reset(): void;
}

/**
 * A conversation by voice, from the tap or «Oye Kira» to the spoken reply.
 * No React and no browser here: the microphone, the server and the speaker
 * come from outside (use-voice-copilot.ts), so every path can be tested.
 */

/**
 * off        the microphone is closed
 * opening    asking for the microphone
 * armed      hands-free: waiting for «Oye Kira», on this device only
 * listening  recording an order
 * thinking   the order is at the server, or the Copilot is answering
 * speaking   reading the reply aloud
 * confirming waiting for «sí, confirma»
 */
export type VoicePhase = "off" | "opening" | "armed" | "listening" | "thinking" | "speaking" | "confirming";

export type VoiceNotice =
  | "not_heard"
  | "not_confirmed"
  | "mic_lost"
  | { text: string }
  | { mic: string };

export interface VoiceCard {
  id: string;
  preview: string;
  byVoice: boolean;
}

export interface VoiceReply {
  text: string;
  cards: VoiceCard[];
}

export interface VoiceSessionDeps {
  openMic(onSamples: (samples: Float32Array) => void, onLost: () => void): Promise<{ close(): void }>;
  order(wav: ArrayBuffer, opts: { source: "tap" | "wake"; phrase: boolean }): Promise<{ orderId: string | null; text: string; forKira: boolean }>;
  /** The words to the Copilot; null when it failed (the panel already says why). */
  ask(text: string, orderId: string): Promise<VoiceReply | null>;
  decide(cardId: string, wav: ArrayBuffer): Promise<{ decision: "approve" | "reject" | "unclear"; message: string | null }>;
  /** A card was answered: the panel shows it again. */
  onCardClosed(): void;
  /** Reads it aloud; false when it could not. */
  speak(text: string): Promise<boolean>;
  stopSpeaking(): void;
  /** A short tone: the hands are busy and the eyes elsewhere. */
  tone(kind: "start" | "end" | "error"): void;
  /** What the panel says aloud of its own, in the person's language. */
  phrases: { confirm: string; again: string; screen: string };
  onChange(state: { phase: VoicePhase; notice: VoiceNotice | null; level: number }): void;
  /** The words of an error, as the panel shows them; { mic } for the microphone's. */
  explain(error: unknown): VoiceNotice;
}

/** What is kept of the last seconds, so the phrase itself is in the recording. */
const PHRASE_SECONDS = 1.8;
/** After a tap, the first syllable is often already said. */
const TAP_SECONDS = 0.25;
const MAX_UNCLEAR = 2;

const ORDER: EndpointOptions = { noSpeechMs: 6000, endSilenceMs: 1100, maxMs: 30_000 };
const ANSWER: EndpointOptions = { noSpeechMs: 8000, endSilenceMs: 700, maxMs: 9_500 };

interface Recording {
  chunks: Float32Array[];
  end: EndpointDetector;
  done(audio: Float32Array | null): void;
}

export class VoiceSession {
  private phase: VoicePhase = "off";
  private notice: VoiceNotice | null = null;
  private level = 0;
  private mic: { close(): void } | null = null;
  private history = new AudioHistory(3);
  private floor: number | null = null;
  private recording: Recording | null = null;
  private detector: WakeListener | null = null;
  private handsFree = false;
  /** Goes up whenever what was going on is dropped: late answers look at it and leave. */
  private turn = 0;

  constructor(private readonly deps: VoiceSessionDeps) {}

  /** The button: starts an order; while one is being recorded, ends it; while Kira talks, interrupts her. */
  async tap(): Promise<void> {
    if (this.phase === "opening" || this.phase === "thinking") return;
    if (this.phase === "listening") {
      const open = this.recording;
      this.recording = null;
      open?.done(open.end.state === "waiting" ? null : joinSamples(open.chunks));
      return;
    }
    const turn = this.drop();
    if (!(await this.ensureMic(turn))) return;
    await this.takeOrder(turn, { source: "tap", phrase: false, before: TAP_SECONDS });
  }

  /** «Oye Kira». `load` brings the detector (the first time, a few MB). */
  async startHandsFree(load: () => Promise<WakeListener>): Promise<boolean> {
    const turn = this.drop();
    this.forgetDetector();
    this.set("opening");
    let detector: WakeListener;
    try {
      detector = await load();
    } catch (error) {
      if (turn === this.turn) this.stop(this.deps.explain(error));
      return false;
    }
    if (turn !== this.turn) return false;
    detector.reset();
    detector.onHit = () => {
      // Only while waiting for it: not over an order, nor over Kira's own voice.
      if (this.detector !== detector || this.phase !== "armed") return;
      void this.takeOrder(this.drop(), { source: "wake", phrase: true, before: PHRASE_SECONDS });
    };
    this.detector = detector;
    this.handsFree = true;
    if (!(await this.ensureMic(turn))) return false;
    this.rest(turn);
    return true;
  }

  /** Leaves what is going on and, unless hands-free is on, closes the microphone. */
  cancel(): void {
    this.rest(this.drop());
  }

  /** Everything off, hands-free included. */
  stop(notice: VoiceNotice | null = null): void {
    this.handsFree = false;
    this.forgetDetector();
    this.drop();
    this.closeMic();
    this.set("off", notice);
  }

  /** The detector is kept by whoever loaded it (the page reuses it); here it only stops listening. */
  private forgetDetector(): void {
    if (this.detector) this.detector.onHit = null;
    this.detector = null;
  }

  /** The card was answered with the button: nothing more to listen to. */
  cardAnswered(): void {
    if (this.phase === "confirming" || this.phase === "speaking") this.cancel();
  }

  // ---- The conversation ----------------------------------------------

  private async takeOrder(turn: number, opts: { source: "tap" | "wake"; phrase: boolean; before: number }): Promise<void> {
    this.deps.tone("start");
    const audio = await this.record(turn, "listening", ORDER, opts.before);
    if (turn !== this.turn) return;
    if (!audio) return this.rest(turn, opts.phrase ? null : "not_heard");
    this.set("thinking");
    try {
      const heard = await this.deps.order(encodeWav(audio), { source: opts.source, phrase: opts.phrase });
      if (turn !== this.turn) return;
      // It was not for Kira: not a sound, as if nothing had happened.
      if (!heard.forKira) return this.rest(turn);
      if (!heard.orderId || !heard.text) return this.rest(turn, "not_heard");
      this.deps.tone("end");
      const reply = await this.deps.ask(heard.text, heard.orderId);
      if (turn !== this.turn) return;
      if (!reply) return this.rest(turn);
      await this.answer(turn, reply);
    } catch (error) {
      if (turn !== this.turn) return;
      this.deps.tone("error");
      this.rest(turn, this.deps.explain(error));
    }
  }

  private async answer(turn: number, reply: VoiceReply): Promise<void> {
    if (reply.cards.length === 0) {
      await this.say(turn, reply.text);
      if (turn !== this.turn) return;
      // A question back («¿qué Carmen?»): hands-free, the answer needs no «Oye Kira».
      if (this.handsFree && /\?\s*$/.test(reply.text)) {
        return this.takeOrder(turn, { source: "wake", phrase: false, before: 0 });
      }
      return this.rest(turn);
    }
    const card = reply.cards[0];
    if (reply.cards.length > 1 || !card.byVoice) {
      await this.say(turn, `${card.preview}\n${this.deps.phrases.screen}`);
      return this.rest(turn);
    }
    await this.say(turn, `${card.preview}\n${this.deps.phrases.confirm}`);
    for (let unclear = 0; turn === this.turn; ) {
      this.deps.tone("start");
      const audio = await this.record(turn, "confirming", ANSWER, 0);
      if (turn !== this.turn) return;
      // Silence is never a yes: the card stays on the screen.
      if (!audio) return this.rest(turn, "not_confirmed");
      this.set("thinking");
      const answer = await this.deps.decide(card.id, encodeWav(audio));
      if (turn !== this.turn) return;
      if (answer.decision !== "unclear") {
        this.deps.onCardClosed();
        if (answer.message) await this.say(turn, answer.message);
        return this.rest(turn);
      }
      if (++unclear >= MAX_UNCLEAR) {
        await this.say(turn, this.deps.phrases.screen);
        return this.rest(turn, "not_confirmed");
      }
      await this.say(turn, this.deps.phrases.again);
    }
  }

  private async say(turn: number, text: string): Promise<void> {
    if (turn !== this.turn) return;
    this.set("speaking");
    await this.deps.speak(text);
  }

  /** Back to waiting: for «Oye Kira» in hands-free, for a tap otherwise. */
  private rest(turn: number, notice: VoiceNotice | null = null): void {
    if (turn !== this.turn) return;
    if (this.handsFree && this.mic) {
      // Without what Kira has just said aloud.
      this.detector?.reset();
      this.history = new AudioHistory(3);
      this.set("armed", notice);
      return;
    }
    this.closeMic();
    this.set("off", notice);
  }

  /** Drops whatever was going on; what is still on its way finds its turn gone. */
  private drop(): number {
    this.turn++;
    const open = this.recording;
    this.recording = null;
    open?.done(null);
    this.deps.stopSpeaking();
    return this.turn;
  }

  // ---- The microphone ------------------------------------------------

  private async ensureMic(turn: number): Promise<boolean> {
    if (this.mic) return true;
    this.set("opening");
    try {
      const mic = await this.deps.openMic(
        (samples) => this.hear(samples),
        () => this.stop("mic_lost"),
      );
      if (turn !== this.turn) {
        mic.close();
        return false;
      }
      this.mic = mic;
      this.floor = null;
      this.history = new AudioHistory(3);
      return true;
    } catch (error) {
      if (turn === this.turn) this.stop(this.deps.explain(error));
      return false;
    }
  }

  private closeMic(): void {
    this.mic?.close();
    this.mic = null;
    this.level = 0;
  }

  private record(turn: number, phase: "listening" | "confirming", options: EndpointOptions, before: number): Promise<Float32Array | null> {
    if (turn !== this.turn || !this.mic) return Promise.resolve(null);
    return new Promise((done) => {
      const lead = before > 0 ? this.history.last(before) : new Float32Array(0);
      const leadMs = (lead.length / VOICE_SAMPLE_RATE) * 1000;
      this.recording = {
        chunks: lead.length ? [lead] : [],
        end: new EndpointDetector({ ...options, maxMs: (options.maxMs ?? 30_000) - leadMs }, this.floor),
        done,
      };
      this.set(phase);
    });
  }

  private hear(samples: Float32Array): void {
    const db = levelDb(samples);
    // The room: down at once, up slowly (a hairdryer switched on).
    this.floor = this.floor === null ? Math.min(db, -35) : db < this.floor ? this.floor + (db - this.floor) * 0.3 : this.floor + Math.min(0.2, (db - this.floor) * 0.02);
    this.history.push(samples);
    const open = this.recording;
    if (open) {
      this.level = Math.min(1, Math.max(0, (db + 55) / 45));
      open.chunks.push(samples);
      const state = open.end.push(samples);
      if (state === "waiting" || state === "speaking") return this.emit();
      this.recording = null;
      this.level = 0;
      open.done(state === "no_speech" ? null : joinSamples(open.chunks));
      return;
    }
    // A hit comes back through onHit (see startHandsFree).
    if (this.phase === "armed") this.detector?.push(samples);
  }

  private set(phase: VoicePhase, notice: VoiceNotice | null = null): void {
    this.phase = phase;
    this.notice = notice;
    this.emit();
  }

  private emit(): void {
    this.deps.onChange({ phase: this.phase, notice: this.notice, level: this.level });
  }
}
