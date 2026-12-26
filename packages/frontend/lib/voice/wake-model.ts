import type * as Ort from "onnxruntime-web";

/**
 * «Oye Kira», heard by a small model trained for the phrase: anyone's voice,
 * nothing to teach, and the audio never leaves the device.
 *
 * Three models run in the browser, one step every 80 ms:
 *   melspectrogram.onnx  the sound, as 32 mel bands every 10 ms
 *   embedding_model.onnx 96 numbers that sum up the last 0,76 s
 *   oye-kira.onnx        the last 16 of those (1,28 s): is it the phrase?
 * The first two are openWakeWord's (Apache 2.0); the third is ours, trained
 * with synthetic voices (tools/wake-word-training). onnxruntime-web runs them
 * from static files, loaded only when hands-free is switched on.
 */

const STEP = 1280; // 80 ms at 16 kHz
const MEL_OVERLAP = 480; // three 10 ms frames of context for the next step
const MEL_WINDOW = 76;
const EMBEDDINGS = 16;
/** At or above this, for STEPS_IN_A_ROW steps, it was the phrase. */
export const WAKE_MODEL_THRESHOLD = 0.95;
/**
 * Three steps in a row (240 ms) at 0,95: the real phrase holds a high score for
 * a moment; other voices over loud noise reach it only briefly. A single very
 * high step is not enough: in a real test it doubled the false alarms.
 * Measured (21 December 2026, model round 3) on one person's real tests with
 * noise that no round trained on (computer and Android phone; 47 phrases, 13
 * false alarms): 37 heard and 4 false alarms, against 42 and 8 at 0,8 for two
 * steps. Quiet takes: 15 of 15. A round 4 trained on more false alarms
 * («Oye, Pilar») did no better and was less sure in quiet, so it was not kept.
 */
const STEPS_IN_A_ROW = 3;
/** After a hit, 1,5 s without another. */
const QUIET_STEPS = 19;
/** Steps waiting to be scored: past this, a slow device drops the oldest. */
const MAX_BACKLOG = 6;
/** The scores of the last 6 seconds, for the test page. */
const RECENT_STEPS = 75;
/**
 * A near voice: the phrase must be this much louder than the loud moments of
 * the 2 s before it. Whoever wears a headset microphone is much louder than the
 * people and machines around; a voice from across the room is not.
 * Off by default: on one person's noisy tests without a headset (21 December
 * 2026) it cost 3 of 61 real phrases and stopped no false alarm that the model
 * itself let through. To be set from a test with a headset; the test page
 * shows the margin of every hit.
 */
export const NEAR_VOICE_DB = 4;
/** Loudness every 20 ms: 4 per step. */
const LEVEL_FRAME = 320;
const PHRASE_FRAMES = 64; // 1,28 s: what the model looks at
const BEFORE_FRAMES = 100; // the 2 s before it

export interface WakeModelHit {
  score: number;
  /** How much louder than the background it was, in dB (null: not enough heard yet). */
  nearDb?: number | null;
}

export interface WakeModelFiles {
  /** Where the models and onnxruntime-web's files are served, ending in /. */
  base: string;
  /** How a model's bytes are fetched (tests read them from disk). */
  bytes?: (url: string) => Promise<Uint8Array>;
}

type Session = Ort.InferenceSession;

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`wake model: ${url} ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

let runtime: Promise<typeof Ort> | null = null;

/** onnxruntime-web from the static files, outside the bundle; once per page. */
function loadRuntime(base: string): Promise<typeof Ort> {
  runtime ??= (import(/* webpackIgnore: true */ `${base}ort.wasm.min.mjs`) as Promise<typeof Ort>).then((ort) => {
    ort.env.wasm.wasmPaths = base;
    // Threads need a cross-origin isolated page; one is plenty for these models.
    ort.env.wasm.numThreads = 1;
    return ort;
  });
  runtime.catch(() => {
    runtime = null;
  });
  return runtime;
}

export class WakeModel {
  /** Called with each hit. */
  onHit: ((hit: WakeModelHit) => void) | null = null;
  /** A phrase that was not near enough to count (the test page shows it). */
  onIgnored: ((hit: WakeModelHit) => void) | null = null;
  /** The last score, 0 to 1 (the test page shows it). */
  lastScore = 0;

  private pending: Float32Array[] = [];
  private pendingLength = 0;
  private tail = new Float32Array(0);
  private mel: Float32Array[] = [];
  private embeddings: Float32Array[] = [];
  private busy = false;
  private quiet = 0;
  private above = 0;
  private recent: number[] = [];
  private levels: number[] = [];
  private generation = 0;
  private closed = false;

  private constructor(
    private readonly ort: typeof Ort,
    private readonly melModel: Session,
    private readonly embeddingModel: Session,
    private readonly wakeModel: Session,
    private readonly threshold: number,
    private readonly nearVoiceDb: number | null,
  ) {}

  /** nearVoiceDb null: any voice counts, however far. */
  static async load(files: WakeModelFiles, threshold = WAKE_MODEL_THRESHOLD, nearVoiceDb: number | null = null): Promise<WakeModel> {
    const ort = await loadRuntime(files.base);
    const read = files.bytes ?? fetchBytes;
    const open = async (name: string) =>
      ort.InferenceSession.create(await read(`${files.base}${name}`), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    const [mel, embedding, wake] = await Promise.all([open("melspectrogram.onnx"), open("embedding_model.onnx"), open("oye-kira.onnx")]);
    return new WakeModel(ort, mel, embedding, wake, threshold, nearVoiceDb);
  }

  /** The highest score of the last 6 seconds: how near a miss was. */
  get recentBest(): number {
    return this.recent.length ? Math.max(...this.recent) : 0;
  }

  /** 16 kHz samples, any length. Hits arrive through onHit. */
  push(samples: Float32Array): void {
    if (this.closed) return;
    this.pending.push(samples);
    this.pendingLength += samples.length;
    // A slow device: keep only the latest steps.
    while (this.pendingLength > STEP * MAX_BACKLOG && this.pending.length > 1) {
      this.pendingLength -= this.pending.shift()!.length;
    }
    void this.drain();
  }

  /** Forgets what was heard (Kira's own voice, a finished order). */
  reset(): void {
    this.generation++;
    this.pending = [];
    this.pendingLength = 0;
    this.tail = new Float32Array(0);
    this.mel = [];
    this.embeddings = [];
    this.quiet = 0;
    this.above = 0;
    this.recent = [];
    this.levels = [];
    this.lastScore = 0;
  }

  close(): void {
    this.closed = true;
    this.reset();
    this.onHit = null;
    for (const session of [this.melModel, this.embeddingModel, this.wakeModel]) void session.release().catch(() => undefined);
  }

  private takeStep(): Float32Array | null {
    if (this.pendingLength < STEP) return null;
    const step = new Float32Array(STEP);
    let at = 0;
    while (at < STEP) {
      const head = this.pending[0];
      const take = Math.min(head.length, STEP - at);
      step.set(head.subarray(0, take), at);
      at += take;
      if (take === head.length) this.pending.shift();
      else this.pending[0] = head.subarray(take);
    }
    this.pendingLength -= STEP;
    return step;
  }

  private async drain(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (let step = this.takeStep(); step && !this.closed; step = this.takeStep()) {
        const generation = this.generation;
        this.keepLevels(step);
        const score = await this.score(step);
        if (generation !== this.generation || score === null) continue;
        this.lastScore = score;
        this.recent.push(score);
        if (this.recent.length > RECENT_STEPS) this.recent.shift();
        if (this.quiet > 0) {
          this.quiet--;
          continue;
        }
        this.above = score >= this.threshold ? this.above + 1 : 0;
        if (this.above >= STEPS_IN_A_ROW) {
          this.above = 0;
          this.quiet = QUIET_STEPS;
          const nearDb = this.nearDb();
          const near = this.nearVoiceDb === null || nearDb === null || nearDb >= this.nearVoiceDb;
          (near ? this.onHit : this.onIgnored)?.({ score, nearDb });
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private keepLevels(step: Float32Array): void {
    for (let at = 0; at + LEVEL_FRAME <= step.length; at += LEVEL_FRAME) {
      let sum = 0;
      for (let i = at; i < at + LEVEL_FRAME; i++) sum += step[i] * step[i];
      this.levels.push(10 * Math.log10(sum / LEVEL_FRAME + 1e-12));
    }
    const keep = PHRASE_FRAMES + BEFORE_FRAMES;
    if (this.levels.length > keep) this.levels.splice(0, this.levels.length - keep);
  }

  /** The phrase's loud frames against the loud frames of the 2 s before; null without 1 s of before. */
  nearDb(): number | null {
    const before = this.levels.slice(0, -PHRASE_FRAMES);
    if (before.length < BEFORE_FRAMES / 2) return null;
    return percentile(this.levels.slice(-PHRASE_FRAMES), 0.9) - percentile(before, 0.8);
  }

  /** One 80 ms step: new mel frames, a new embedding, and the score once there are 16. */
  async score(step: Float32Array): Promise<number | null> {
    const { Tensor } = this.ort;
    const input = new Float32Array(this.tail.length + step.length);
    input.set(this.tail);
    input.set(step, this.tail.length);
    this.tail = input.slice(-MEL_OVERLAP);
    // The models were trained on 16-bit values.
    const pcm = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(input[i] * 32767)));
    if (input.length < STEP + MEL_OVERLAP) return null;

    const melOut = await this.melModel.run({ [this.melModel.inputNames[0]]: new Tensor("float32", pcm, [1, pcm.length]) });
    const spec = melOut[this.melModel.outputNames[0]].data as Float32Array;
    for (let f = 0; f + 32 <= spec.length; f += 32) {
      const frame = new Float32Array(32);
      for (let b = 0; b < 32; b++) frame[b] = spec[f + b] / 10 + 2;
      this.mel.push(frame);
    }
    if (this.mel.length > MEL_WINDOW) this.mel.splice(0, this.mel.length - MEL_WINDOW);
    if (this.mel.length < MEL_WINDOW) return null;

    const window = new Float32Array(MEL_WINDOW * 32);
    this.mel.forEach((frame, i) => window.set(frame, i * 32));
    const embOut = await this.embeddingModel.run({
      [this.embeddingModel.inputNames[0]]: new Tensor("float32", window, [1, MEL_WINDOW, 32, 1]),
    });
    this.embeddings.push(Float32Array.from(embOut[this.embeddingModel.outputNames[0]].data as Float32Array));
    if (this.embeddings.length > EMBEDDINGS) this.embeddings.shift();
    if (this.embeddings.length < EMBEDDINGS) return null;

    const features = new Float32Array(EMBEDDINGS * 96);
    this.embeddings.forEach((e, i) => features.set(e, i * 96));
    const out = await this.wakeModel.run({ features: new Tensor("float32", features, [1, EMBEDDINGS, 96]) });
    return (out.score.data as Float32Array)[0];
  }
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}
