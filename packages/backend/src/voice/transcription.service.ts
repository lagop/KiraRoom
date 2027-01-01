import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

export const TRANSCRIPTION_PROVIDERS = ["deepgram", "groq", "mistral"] as const;
export type TranscriptionProvider = (typeof TRANSCRIPTION_PROVIDERS)[number];

export interface Transcription {
  text: string;
  provider: TranscriptionProvider;
  /** What it cost, in millionths of a US dollar. */
  costMicroUsd: number;
}

/** An order is answered within this or given back: nobody stands waiting longer with a client in the chair. */
const TIMEOUT_MS = 12_000;

/**
 * US dollars a minute, from each provider's price list (2026-12-20).
 * Mistral's could not be confirmed: counted at Deepgram's, the dearest.
 */
const USD_PER_MINUTE: Record<TranscriptionProvider, number> = {
  deepgram: 0.0043 + 0.0013, // nova-3 in one language, and the names it is given
  groq: 0.111 / 60, // whisper-large-v3
  mistral: 0.0056,
};
/** Groq bills at least this much of each recording. */
const GROQ_MIN_SECONDS = 10;

const KEY_OF: Record<TranscriptionProvider, string> = {
  deepgram: "DEEPGRAM_API_KEY",
  groq: "GROQ_API_KEY",
  mistral: "MISTRAL_API_KEY",
};
const DEFAULT_MODEL: Record<TranscriptionProvider, string> = {
  deepgram: "nova-3",
  groq: "whisper-large-v3",
  mistral: "voxtral-mini-latest",
};

/** Names and services go along as hints: a few dozen is what the providers advise. */
const MAX_TERMS = 50;
/** Groq's hint is a text of at most 224 tokens; a longer one is cut by its end. */
const GROQ_PROMPT_CHARS = 500;

/**
 * Speech to text. One provider at a time, chosen in the server's settings
 * (VOICE_STT_PROVIDER), so changing it is a setting and not a release. The
 * audio is sent and forgotten: never written to disk, a table or a log, and
 * neither is the text.
 */
@Injectable()
export class TranscriptionService {
  private readonly logger = new Logger(TranscriptionService.name);

  constructor(private readonly config: ConfigService) {}

  /** The provider in use, or null when it is not set up (and so voice is off). */
  provider(): TranscriptionProvider | null {
    const named = this.setting("VOICE_STT_PROVIDER").toLowerCase() || "deepgram";
    const provider = TRANSCRIPTION_PROVIDERS.find((p) => p === named);
    return provider && this.setting(KEY_OF[provider]) ? provider : null;
  }

  async transcribe(wav: Buffer, audioMs: number, terms: string[]): Promise<Transcription> {
    const provider = this.provider();
    if (!provider) throw new Error("transcription_not_configured");
    const hints = cleanTerms(terms);
    const started = Date.now();
    try {
      const text = await this[provider](wav, hints);
      this.logger.log(`Transcribed ${audioMs}ms with ${provider} in ${Date.now() - started}ms`);
      return { text: text.trim(), provider, costMicroUsd: transcriptionCost(provider, audioMs) };
    } catch (error) {
      this.logger.error(`Transcription failed with ${provider} after ${Date.now() - started}ms: ${(error as Error).message}`);
      throw error;
    }
  }

  private async deepgram(wav: Buffer, terms: string[]): Promise<string> {
    const query = new URLSearchParams({
      model: this.model("deepgram"),
      language: "es",
      smart_format: "true",
      // Nothing is kept or used to train their models.
      mip_opt_out: "true",
    });
    terms.forEach((term) => query.append("keyterm", term));
    // Their European host: the audio is processed in the EU.
    const body = await this.call(`https://api.eu.deepgram.com/v1/listen?${query}`, {
      headers: { Authorization: `Token ${this.setting("DEEPGRAM_API_KEY")}`, "Content-Type": "audio/wav" },
      body: new Uint8Array(wav),
    });
    return textOf(body?.results?.channels?.[0]?.alternatives?.[0]?.transcript);
  }

  private async groq(wav: Buffer, terms: string[]): Promise<string> {
    const form = this.form(wav, "groq");
    if (terms.length) form.append("prompt", terms.join(", ").slice(0, GROQ_PROMPT_CHARS));
    const body = await this.call("https://api.groq.com/openai/v1/audio/transcriptions", {
      headers: { Authorization: `Bearer ${this.setting("GROQ_API_KEY")}` },
      body: form,
    });
    return textOf(body?.text);
  }

  private async mistral(wav: Buffer, terms: string[]): Promise<string> {
    const form = this.form(wav, "mistral");
    terms.forEach((term) => form.append("context_bias", term));
    const body = await this.call("https://api.mistral.ai/v1/audio/transcriptions", {
      headers: { Authorization: `Bearer ${this.setting("MISTRAL_API_KEY")}` },
      body: form,
    });
    return textOf(body?.text);
  }

  private form(wav: Buffer, provider: TranscriptionProvider): FormData {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "orden.wav");
    form.append("model", this.model(provider));
    form.append("language", "es");
    return form;
  }

  private async call(url: string, init: { headers: Record<string, string>; body: any }): Promise<any> {
    const res = await fetch(url, { method: "POST", ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    // The status alone: an error body may quote what was sent.
    if (!res.ok) throw new Error(`http_${res.status}`);
    return res.json();
  }

  private model(provider: TranscriptionProvider): string {
    return this.setting("VOICE_STT_MODEL") || DEFAULT_MODEL[provider];
  }

  private setting(name: string): string {
    return String(this.config.get<string>(name) ?? "").trim();
  }
}

function textOf(value: unknown): string {
  if (typeof value !== "string") throw new Error("no_transcript_in_answer");
  return value;
}

/** Each name once, without odd characters, and no more than the provider takes. */
export function cleanTerms(terms: string[]): string[] {
  const seen = new Map<string, string>();
  for (const term of terms) {
    const clean = term.replace(/[^\p{L}\p{N}'’. -]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40);
    if (clean.length > 1 && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean);
  }
  return [...seen.values()].slice(0, MAX_TERMS);
}

export function transcriptionCost(provider: TranscriptionProvider, audioMs: number): number {
  const seconds = provider === "groq" ? Math.max(GROQ_MIN_SECONDS, audioMs / 1000) : audioMs / 1000;
  return Math.round((seconds / 60) * USD_PER_MINUTE[provider] * 1_000_000);
}
