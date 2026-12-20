import { VOICE_SAMPLE_RATE, levelDb } from "./audio";

/**
 * «Oye Kira», recognised in the browser and never sent anywhere to be
 * recognised.
 *
 * The person says the phrase a few times (enrolment) and the panel keeps
 * what it sounds like, on that device only. While hands-free is on, the last
 * two seconds heard are compared with those samples, stretching time as
 * needed (dynamic time warping over MFCCs). It follows that:
 *
 * - it needs no model to download and no licence, and works in any language;
 * - it answers the voice that taught it, not the radio or a client;
 * - it is only a first filter. What follows is transcribed, and an order that
 *   does not start with the phrase is thrown away (stripWakePhrase in
 *   @kira/shared), so it may err on the side of hearing too much.
 */

const FRAME = 400; // 25 ms
const HOP = 160; // 10 ms
const FFT = 512;
const MELS = 26;
const COEFFS = 12;
/** Frames between two comparisons (80 ms). */
const EVERY = 8;
const HISTORY_FRAMES = 220;

export const WAKE_SAMPLES_NEEDED = 4;
export const WAKE_SAMPLE_MIN_MS = 350;
export const WAKE_SAMPLE_MAX_MS = 1800;

const hamming = Float32Array.from({ length: FRAME }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FRAME - 1)));

const melBank: Float32Array[] = (() => {
  const mel = (f: number) => 2595 * Math.log10(1 + f / 700);
  const hz = (m: number) => 700 * (10 ** (m / 2595) - 1);
  // From 200 Hz: below it there is mostly the hum of the dryers.
  const low = mel(200);
  const high = mel(7000);
  const points = Array.from({ length: MELS + 2 }, (_, i) =>
    (hz(low + ((high - low) * i) / (MELS + 1)) * FFT) / VOICE_SAMPLE_RATE);
  return Array.from({ length: MELS }, (_, m) =>
    Float32Array.from({ length: FFT / 2 + 1 }, (_, k) => {
      const [a, b, c] = [points[m], points[m + 1], points[m + 2]];
      if (k <= a || k >= c) return 0;
      return k <= b ? (k - a) / (b - a) : (c - k) / (c - b);
    }),
  );
})();

/** The first and last FFT bin each filter covers. */
const melRange = melBank.map((bank) => {
  let last = bank.length - 1;
  while (last > 0 && bank[last] === 0) last--;
  return [Math.max(0, bank.findIndex((v) => v > 0)), last] as const;
});

const dct: Float32Array[] = Array.from({ length: COEFFS }, (_, c) =>
  Float32Array.from({ length: MELS }, (_, m) => Math.cos((Math.PI * (c + 1) * (m + 0.5)) / MELS)),
);

const cosines = Float32Array.from({ length: FFT / 2 }, (_, k) => Math.cos((-2 * Math.PI * k) / FFT));
const sines = Float32Array.from({ length: FFT / 2 }, (_, k) => Math.sin((-2 * Math.PI * k) / FFT));

function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = cosines[k * step];
        const wi = sines[k * step];
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}

/** What one 25 ms frame sounds like, in 12 numbers that ignore its loudness. */
export function mfcc(frame: Float32Array): Float32Array {
  const re = new Float32Array(FFT);
  const im = new Float32Array(FFT);
  for (let i = 0; i < FRAME; i++) re[i] = (frame[i] - (i > 0 ? 0.97 * frame[i - 1] : 0)) * hamming[i];
  fft(re, im);
  const energies = new Float32Array(MELS);
  for (let m = 0; m < MELS; m++) {
    let sum = 0;
    for (let k = melRange[m][0]; k <= melRange[m][1]; k++) sum += melBank[m][k] * (re[k] * re[k] + im[k] * im[k]);
    energies[m] = Math.log(sum + 1e-6);
  }
  const out = new Float32Array(COEFFS);
  for (let c = 0; c < COEFFS; c++) {
    let sum = 0;
    for (let m = 0; m < MELS; m++) sum += energies[m] * dct[c][m];
    out[c] = sum;
  }
  return out;
}

export function features(samples: Float32Array): Float32Array[] {
  const out: Float32Array[] = [];
  for (let at = 0; at + FRAME <= samples.length; at += HOP) out.push(mfcc(samples.subarray(at, at + FRAME)));
  return out;
}

/**
 * Each number relative to its own average and spread in the recording: the
 * same voice through another microphone sounds alike after it, and a stretch
 * of plain noise stops looking a little like everything.
 */
function normalised(frames: Float32Array[]): Float32Array[] {
  const mean = new Float32Array(COEFFS);
  const spread = new Float32Array(COEFFS);
  for (const f of frames) for (let c = 0; c < COEFFS; c++) mean[c] += f[c] / frames.length;
  for (const f of frames) for (let c = 0; c < COEFFS; c++) spread[c] += (f[c] - mean[c]) ** 2 / frames.length;
  return frames.map((f) => {
    const out = new Float32Array(COEFFS);
    for (let c = 0; c < COEFFS; c++) out[c] = (f[c] - mean[c]) / (Math.sqrt(spread[c]) + 1e-3);
    return out;
  });
}

function frameDistance(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let c = 0; c < COEFFS; c++) sum += (a[c] - b[c]) ** 2;
  return Math.sqrt(sum);
}

/**
 * How far apart two recordings are, along their best alignment (time
 * stretched as needed). The first one is cut in two halves, «Oye» and «Kira»,
 * and the answer is the worse of the two: an average over the whole phrase
 * let «Oye» followed by any word, or any word followed by «Kira», come close.
 */
export function warpedDistance(a: Float32Array[], b: Float32Array[]): number {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return Infinity;
  const band = Math.max(Math.abs(n - m), Math.ceil(Math.max(n, m) * 0.25)) + 1;
  const width = m + 1;
  const total = new Float64Array((n + 1) * width).fill(Infinity);
  const cell = new Float64Array((n + 1) * width);
  /** 0: from both, 1: from the row above, 2: from the left. */
  const step = new Uint8Array((n + 1) * width);
  total[0] = 0;
  for (let i = 1; i <= n; i++) {
    const centre = (i * m) / n;
    const from = Math.max(1, Math.floor(centre - band));
    const to = Math.min(m, Math.ceil(centre + band));
    for (let j = from; j <= to; j++) {
      const at = i * width + j;
      const d = frameDistance(a[i - 1], b[j - 1]);
      // A diagonal step moves in both recordings, so it counts double.
      const both = total[at - width - 1] + 2 * d;
      const up = total[at - width] + d;
      const left = total[at - 1] + d;
      cell[at] = d;
      if (both <= up && both <= left) {
        total[at] = both;
        step[at] = 0;
      } else if (up <= left) {
        total[at] = up;
        step[at] = 1;
      } else {
        total[at] = left;
        step[at] = 2;
      }
    }
  }
  if (!Number.isFinite(total[n * width + m])) return Infinity;
  const sum = [0, 0];
  const count = [0, 0];
  for (let i = n, j = m; i > 0 && j > 0; ) {
    const at = i * width + j;
    const half = i - 1 < n / 2 ? 0 : 1;
    sum[half] += cell[at];
    count[half] += 1;
    const s = step[at];
    if (s !== 2) i--;
    if (s !== 1) j--;
  }
  return Math.max(sum[0] / Math.max(1, count[0]), sum[1] / Math.max(1, count[1]));
}

/** A sound shorter than this on its own is a click (the tap on the button), not a word. */
const CLICK_FRAMES = 8;
/**
 * Silences shorter than this are inside the phrase. People pause in «Oye…
 * Kira»: at 0,3 s some takes kept only «Kira» and the four looked like four
 * different people (the first real test: 3,0 - 3,7 apart).
 */
const JOIN_FRAMES = 70;

/**
 * The part of a recording with the voice in it: clicks left out, the sounds
 * a short pause apart joined, and of what is left the loudest stretch.
 */
export function trimSilence(samples: Float32Array): Float32Array {
  const levels: number[] = [];
  for (let at = 0; at + HOP <= samples.length; at += HOP) levels.push(levelDb(samples.subarray(at, at + HOP)));
  if (levels.length === 0) return samples;
  const sorted = [...levels].sort((x, y) => x - y);
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const peak = sorted[sorted.length - 1];
  const gate = Math.max(floor + 8, peak - 30);
  type Stretch = { first: number; last: number; energy: number };
  const sounds: Stretch[] = [];
  levels.forEach((level, i) => {
    if (level <= gate) return;
    const open = sounds[sounds.length - 1];
    const energy = 10 ** (level / 10);
    if (open && i - open.last <= 3) {
      open.last = i;
      open.energy += energy;
    } else sounds.push({ first: i, last: i, energy });
  });
  const words = sounds.filter((x) => x.last - x.first + 1 >= CLICK_FRAMES);
  const kept = words.length ? words : sounds;
  if (kept.length === 0) return new Float32Array(0);
  const groups: Stretch[] = [];
  for (const sound of kept) {
    const open = groups[groups.length - 1];
    if (open && sound.first - open.last <= JOIN_FRAMES) {
      open.last = sound.last;
      open.energy += sound.energy;
    } else groups.push({ ...sound });
  }
  const { first, last } = groups.reduce((x, y) => (y.energy > x.energy ? y : x));
  return samples.slice(Math.max(0, first - 2) * HOP, Math.min(samples.length, (last + 3) * HOP));
}

/** What the device keeps of the enrolment: numbers, not audio. */
export interface WakeProfile {
  version: 1;
  samples: number[][][];
  /** Below this distance it is the phrase. */
  threshold: number;
  createdAt: string;
}

export type WakeSampleProblem = "too_short" | "too_long";

const restore = (rows: number[][]) => rows.map((r) => Float32Array.from(r));

/**
 * Why a recording cannot be one of the samples, or null. Only its length:
 * a person never says the phrase twice the same way, so one take is not
 * compared with the one before (see outlierTake).
 */
export function sampleProblem(samples: Float32Array): WakeSampleProblem | null {
  const ms = (trimSilence(samples).length / VOICE_SAMPLE_RATE) * 1000;
  if (ms < WAKE_SAMPLE_MIN_MS) return "too_short";
  if (ms > WAKE_SAMPLE_MAX_MS) return "too_long";
  return null;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Distance between every two takes. */
function takeDistances(recordings: Float32Array[]): number[][] {
  const takes = recordings.map((r) => normalised(features(trimSilence(r))));
  const out = takes.map(() => takes.map(() => 0));
  for (let i = 0; i < takes.length; i++)
    for (let j = i + 1; j < takes.length; j++) out[i][j] = out[j][i] = warpedDistance(takes[i], takes[j]);
  return out;
}

/** How far each take is from the others (the median), for the test page. */
export function takeSpread(recordings: Float32Array[]): number[] {
  const d = takeDistances(recordings);
  return d.map((row, i) => median(row.filter((_, j) => j !== i)));
}

/**
 * The take that does not sound like the rest (said wrong, a cough, someone
 * else talking), to be said again; null when they agree, even if loosely.
 */
export function outlierTake(recordings: Float32Array[]): number | null {
  if (recordings.length < 3) return null;
  const d = takeDistances(recordings);
  const spread = d.map((row, i) => median(row.filter((_, j) => j !== i)));
  const worst = spread.indexOf(Math.max(...spread));
  const rest: number[] = [];
  for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) if (i !== worst && j !== worst) rest.push(d[i][j]);
  return spread[worst] > Math.max(DIFFERENT, median(rest) * 1.6) ? worst : null;
}

/**
 * Measured on 2026-12-20 with three synthetic Spanish voices (worse half of
 * the phrase, see warpedDistance):
 *
 *   the phrase again, same voice            0,4 - 1,4
 *   the same phrase, another voice          2,4 or more
 *   another sentence                        3,1 or more
 *   «Oye» or «Kira» alone                   2,9 or more
 *   «Oye» + another word, «Hola, Kira»      2,4 or more («Oye, tira»: 1,9)
 *
 * With the threshold at 2,3 - 2,35 none of the 195 half phrases and other
 * sentences set it off, quiet or with noise, while the phrase is heard 63/63
 * in quiet, 61/63 with noise 15 dB below and 26/63 with noise 8 dB below (a
 * headset there). Before, a threshold of 3 let all of them in. A real salon
 * still has to be measured (tools/voice-lab).
 */
const STRICT_THRESHOLD = 2.3;
const LOOSE_THRESHOLD = 2.35;
/** The most room a person who varies a lot gets: half the phrase stays out. */
const WIDEST_THRESHOLD = 2.35;
/** A take this far from the others, while they agree, was not the phrase. */
const DIFFERENT = 2.0;

/** Builds the profile from the recordings of the phrase. `sensitivity`: 0 strict, 1 hears too much. */
export function buildWakeProfile(recordings: Float32Array[], sensitivity = 0.5, now: Date = new Date()): WakeProfile {
  const samples = recordings.map((r) => normalised(features(trimSilence(r))));
  const distances: number[] = [];
  for (let i = 0; i < samples.length; i++)
    for (let j = i + 1; j < samples.length; j++) distances.push(warpedDistance(samples[i], samples[j]));
  const spread = distances.length ? distances.reduce((a, b) => a + b, 0) / distances.length : 0;
  // Someone who says it differently each time needs more room. It may then
  // hear other things too: the server throws away what does not start with
  // the phrase, at the cost of one transcription.
  const room = STRICT_THRESHOLD + (LOOSE_THRESHOLD - STRICT_THRESHOLD) * Math.min(1, Math.max(0, sensitivity));
  const threshold = Math.min(WIDEST_THRESHOLD, Math.max(room, spread * 1.3));
  return {
    version: 1,
    samples: samples.map((s) => s.map((f) => Array.from(f, (v) => Math.round(v * 100) / 100))),
    threshold,
    createdAt: now.toISOString(),
  };
}

export interface WakeHit {
  /** 0 = identical, 1 = just inside the threshold. */
  closeness: number;
  /** How far it was (the test page shows it). */
  distance: number;
  /** Heard on the second try: twice close, a moment apart. */
  repeated: boolean;
}

/**
 * Close enough that, said again within a few seconds, it counts. Synthetic
 * set: with noise 8 dB below, the phrase said twice is heard 12/18 (8/18
 * once); half a phrase said twice in quiet gets in 1/90 (13/90 at 1,07).
 */
const NEAR = 1.04;
/** The second try: after the first one ended (0,5 s) and within 4 s. */
const REPEAT_AFTER = 50;
const REPEAT_WITHIN = 400;
/** The checks of the last 6 seconds, for the closest one. */
const RECENT_CHECKS = 75;

export class WakeWordDetector {
  private readonly samples: Float32Array[][];
  private readonly threshold: number;
  private history: Float32Array[] = [];
  private rest = new Float32Array(0);
  private sinceCheck = 0;
  /** Frames to ignore: after a hit, and at the start. */
  private quiet = 0;
  /** The closest the last comparisons came, for the test page. */
  lastDistance = Infinity;
  private frames = 0;
  private nearAt = -Infinity;
  private recent: number[] = [];

  constructor(profile: WakeProfile) {
    this.samples = profile.samples.map(restore);
    this.threshold = profile.threshold;
  }

  reset(): void {
    this.history = [];
    this.rest = new Float32Array(0);
    this.sinceCheck = 0;
    this.quiet = 0;
    this.lastDistance = Infinity;
    this.frames = 0;
    this.nearAt = -Infinity;
    this.recent = [];
  }

  /** The closest it came in the last 6 seconds: how near a miss was. */
  get recentBest(): number {
    return this.recent.length ? Math.min(...this.recent) : Infinity;
  }

  push(chunk: Float32Array): WakeHit | null {
    const all = new Float32Array(this.rest.length + chunk.length);
    all.set(this.rest);
    all.set(chunk, this.rest.length);
    let at = 0;
    let hit: WakeHit | null = null;
    for (; at + FRAME <= all.length; at += HOP) {
      this.history.push(mfcc(all.subarray(at, at + FRAME)));
      this.frames++;
      if (this.history.length > HISTORY_FRAMES) this.history.shift();
      if (this.quiet > 0) {
        this.quiet--;
        continue;
      }
      if (++this.sinceCheck < EVERY) continue;
      this.sinceCheck = 0;
      hit = hit ?? this.compare();
    }
    this.rest = all.slice(at);
    return hit;
  }

  private compare(): WakeHit | null {
    let best = Infinity;
    for (const sample of this.samples) {
      // Said faster or slower than when it was taught.
      for (const stretch of [0.85, 1, 1.2]) {
        const length = Math.round(sample.length * stretch);
        if (length > this.history.length) continue;
        best = Math.min(best, warpedDistance(sample, normalised(this.history.slice(-length))));
      }
    }
    this.lastDistance = best;
    this.recent.push(best);
    if (this.recent.length > RECENT_CHECKS) this.recent.shift();
    if (best <= this.threshold) return this.hit(best, false);
    if (best > this.threshold * NEAR) return null;
    // Not heard, the person says it again: two near misses a moment apart.
    const since = this.frames - this.nearAt;
    if (since > REPEAT_AFTER && since < REPEAT_WITHIN) return this.hit(best, true);
    this.nearAt = this.frames;
    return null;
  }

  private hit(distance: number, repeated: boolean): WakeHit {
    this.quiet = 100;
    this.nearAt = -Infinity;
    return { closeness: Math.min(1, distance / this.threshold), distance, repeated };
  }
}
