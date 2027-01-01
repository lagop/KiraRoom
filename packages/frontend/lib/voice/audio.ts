/**
 * Plain audio maths for the voice Copilot: no browser API, so the specs and
 * the test page (tools/voice-lab) run the same code as the panel.
 *
 * Everything works on 16 kHz mono samples between -1 and 1, the format the
 * transcription providers expect.
 */

export const VOICE_SAMPLE_RATE = 16_000;

/** Turns the device's rate (44.1 or 48 kHz) into 16 kHz, chunk after chunk. */
export class Resampler {
  private readonly step: number;
  /** Where the next output sample starts, in input samples, relative to the next chunk. */
  private position = 0;
  private sum = 0;
  private weight = 0;

  constructor(inputRate: number, outputRate: number = VOICE_SAMPLE_RATE) {
    if (inputRate < outputRate) throw new Error(`Unsupported sample rate: ${inputRate}`);
    this.step = inputRate / outputRate;
  }

  /**
   * Each output sample is the mean of the input it covers: enough of a
   * low-pass for speech, and it keeps no state but the open sample.
   */
  push(input: Float32Array): Float32Array {
    if (this.step === 1) return input.slice();
    const out: number[] = [];
    for (let i = 0; i < input.length; i++) {
      let from = i;
      const to = i + 1;
      while (to - from > 1e-9) {
        const end = this.position + this.step;
        const until = Math.min(to, end);
        this.sum += input[i] * (until - from);
        this.weight += until - from;
        from = until;
        if (end - until < 1e-9) {
          out.push(this.sum / this.weight);
          this.sum = 0;
          this.weight = 0;
          this.position = end;
        }
      }
    }
    this.position -= input.length;
    return Float32Array.from(out);
  }
}

/** Loudness of a chunk in dB below full scale (0 = as loud as it gets). */
export function levelDb(samples: Float32Array): number {
  if (samples.length === 0) return -100;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.max(-100, 10 * Math.log10(sum / samples.length + 1e-10));
}

/** The last seconds heard, kept so the first word after a trigger is not lost. */
export class AudioHistory {
  private readonly data: Float32Array;
  private next = 0;
  private total = 0;

  constructor(seconds: number) {
    this.data = new Float32Array(Math.round(seconds * VOICE_SAMPLE_RATE));
  }

  push(samples: Float32Array): void {
    for (let i = 0; i < samples.length; i++) {
      this.data[this.next] = samples[i];
      this.next = (this.next + 1) % this.data.length;
    }
    this.total += samples.length;
  }

  /** The last `seconds`, or as much as there is. */
  last(seconds: number): Float32Array {
    const count = Math.min(Math.round(seconds * VOICE_SAMPLE_RATE), this.data.length, this.total);
    const out = new Float32Array(count);
    const start = (this.next - count + this.data.length) % this.data.length;
    for (let i = 0; i < count; i++) out[i] = this.data[(start + i) % this.data.length];
    return out;
  }

  clear(): void {
    this.data.fill(0);
    this.next = 0;
    this.total = 0;
  }
}

export function joinSamples(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** 16-bit mono WAV at 16 kHz: every browser can make it and every provider reads it. */
export function encodeWav(samples: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, VOICE_SAMPLE_RATE, true);
  view.setUint32(28, VOICE_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
  }
  return buffer;
}
