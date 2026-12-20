/**
 * The voice of the Copilot, without a browser: what is recorded and when,
 * the conversation, what is kept on the device.
 *
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/voice/voice.spec.ts
 */

import * as fs from "fs";
import * as path from "path";
import { AudioHistory, encodeWav, joinSamples, Resampler, VOICE_SAMPLE_RATE } from "./audio";
import { EndpointDetector } from "./endpoint";
import { DEFAULT_VOICE_PREFERENCES, readVoicePreferences, saveVoicePreferences } from "./preferences";
import { VoiceSession, type VoiceNotice, type VoicePhase, type VoiceReply, type VoiceSessionDeps } from "./session";
import { pickVoice, speechPieces, spokenText } from "./speak";
import { buildWakeProfile, outlierTake, sampleProblem, trimSilence, WakeWordDetector } from "./wake-word";

let fail = 0;
let pass = 0;
function check(label: string, got: unknown, expected: unknown): void {
  if (JSON.stringify(got) === JSON.stringify(expected)) pass++;
  else {
    fail++;
    console.log(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(got)}`);
  }
}

const samples = (seconds: number) => Math.round(seconds * VOICE_SAMPLE_RATE);
/** A room: faint noise. Not random, so a failure repeats. */
let seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const quiet = (seconds: number) => Float32Array.from({ length: samples(seconds) }, () => noise() * 0.002);
/** Something like a voice: tones that change every 120 ms. */
const said = (seconds: number, tones: number[]) =>
  Float32Array.from({ length: samples(seconds) }, (_, i) => {
    const f = tones[Math.floor((i / samples(seconds)) * tones.length) % tones.length];
    const x = (2 * Math.PI * f * i) / VOICE_SAMPLE_RATE;
    return 0.2 * Math.sin(x) + 0.1 * Math.sin(2.7 * x) + noise() * 0.002;
  });
const PHRASE = [300, 900, 2200, 500, 1500, 700];
const OTHER = [1800, 400, 400, 2600, 1100, 250];

const CHUNK = 1600;
function feed(push: (s: Float32Array) => unknown, audio: Float32Array): unknown[] {
  const out: unknown[] = [];
  for (let at = 0; at < audio.length; at += CHUNK) out.push(push(audio.subarray(at, at + CHUNK)));
  return out;
}

function audioAndEndpoint() {
  const wav = new DataView(encodeWav(new Float32Array([0, 1, -1, 2])));
  check("a WAV of 16-bit mono at 16 kHz", [wav.getUint16(22, true), wav.getUint32(24, true), wav.getUint16(34, true), wav.byteLength], [1, 16_000, 16, 52]);
  check("a loud sample is clipped, not wrapped", wav.getInt16(50, true), 32767);

  const history = new AudioHistory(1);
  history.push(Float32Array.from({ length: samples(2) }, (_, i) => i));
  const last = history.last(0.5);
  check("the last half second", [last.length, last[last.length - 1]], [8000, samples(2) - 1]);

  const resampler = new Resampler(48_000);
  let length = 0;
  for (let i = 0; i < 100; i++) length += resampler.push(new Float32Array(480)).length;
  check("48 kHz becomes 16 kHz", Math.abs(length - 16_000) < 20, true);

  const order = new EndpointDetector();
  feed((s) => order.push(s), quiet(0.5));
  feed((s) => order.push(s), said(1, PHRASE));
  check("still talking", order.state, "speaking");
  feed((s) => order.push(s), quiet(1.4));
  check("ends by itself", order.state, "ended");

  const nobody = new EndpointDetector({ noSpeechMs: 2000 });
  feed((s) => nobody.push(s), quiet(2.2));
  check("nobody spoke", nobody.state, "no_speech");

  const endless = new EndpointDetector({ maxMs: 2000 });
  feed((s) => endless.push(s), said(2.5, PHRASE));
  check("too long", endless.state, "too_long");
}

function wakeWord() {
  /** As it is recorded: with the room around it. */
  const take = (seconds: number) => joinSamples([quiet(0.3), said(seconds, PHRASE), quiet(0.6)]);
  const takes = [1, 2, 3, 4].map(() => take(0.8));
  check("a short noise is not a sample", sampleProblem(take(0.15)), "too_short");
  check("a sentence is not a sample", sampleProblem(take(2.5)), "too_long");
  check("the phrase is", sampleProblem(takes[1]), null);
  // The tap on the button, heard 0.6 s before the phrase.
  const tapped = joinSamples([quiet(0.1), said(0.03, OTHER), quiet(0.6), said(0.8, PHRASE), quiet(0.6)]);
  check("the tap before is left out", Math.round(trimSilence(tapped).length / 1600), Math.round(trimSilence(take(0.8)).length / 1600));
  // «Oye… Kira», with a pause in the middle: both words stay.
  const paused = joinSamples([quiet(0.3), said(0.35, PHRASE), quiet(0.5), said(0.35, OTHER), quiet(0.6)]);
  check("a pause inside the phrase keeps both words", Math.round(trimSilence(paused).length / 1600), 12);
  check("four takes that agree", outlierTake(takes), null);
  const other = joinSamples([quiet(0.3), said(0.8, OTHER), quiet(0.6)]);
  check("the one that was something else", outlierTake([takes[0], takes[1], other, takes[3]]), 2);
  const profile = buildWakeProfile(takes);
  const heard = (audio: Float32Array) => {
    const detector = new WakeWordDetector(JSON.parse(JSON.stringify(profile)));
    feed((s) => detector.push(s), quiet(1));
    return feed((s) => detector.push(s), audio).filter(Boolean).length;
  };
  check("hears the phrase once", heard(said(0.8, PHRASE)), 1);
  check("not another one", heard(said(0.8, OTHER)), 0);
  return profile;
}

function speech() {
  check("a reply, as it is said", spokenText("**Iris** a las 17:30 → [ficha](/x)\n- Debe 35,00 €"), "Iris a las 17:30 a ficha. Debe 35 €.");
  check("cents are kept", spokenText("Son 35,50 €."), "Son 35,50 €.");
  check("a sign in front", spokenText("Son $35.00 hoy."), "Son $35 hoy.");
  const pieces = speechPieces(`${"Una frase cualquiera de la agenda. ".repeat(12)}`.trim());
  check("in short pieces, with nothing lost", [pieces.every((p) => p.length <= 180), pieces.join(" ").length], [true, 35 * 12 - 1]);
  const voices = [
    { lang: "en-US", name: "Samantha" },
    { lang: "es-MX", name: "Paulina natural" },
    { lang: "es-ES", name: "Mónica" },
  ];
  check("the country's voice first", pickVoice(voices, "es-ES")?.name, "Mónica");
  check("no voice in the language", pickVoice([voices[0]], "es-ES"), null);
}

function preferences(profile: ReturnType<typeof buildWakeProfile>) {
  const data = new Map<string, string>();
  const store = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  check("everything off by default", readVoicePreferences("u-1", store), DEFAULT_VOICE_PREFERENCES);
  check("off", DEFAULT_VOICE_PREFERENCES.handsFree, false);
  saveVoicePreferences("u-1", { readAloud: "always", handsFree: true, micId: "m", wake: profile }, store);
  check("kept", readVoicePreferences("u-1", store).handsFree, true);
  check("not another person's on the same device", readVoicePreferences("u-2", store), DEFAULT_VOICE_PREFERENCES);
  data.set("kira_voice:u-1", JSON.stringify({ handsFree: true, wake: { version: 1, samples: "?" } }));
  check("no hands-free without a good phrase", readVoicePreferences("u-1", store).handsFree, false);
  data.set("kira_voice:u-1", "{");
  check("broken storage", readVoicePreferences("u-1", store), DEFAULT_VOICE_PREFERENCES);
}

// ---- The conversation ----

type Answer = { decision: "approve" | "reject" | "unclear"; message: string | null };

function makeSession(opts: {
  replies?: Array<VoiceReply | null>;
  answers?: Answer[];
  forKira?: boolean;
  orderError?: Error;
  micError?: Error;
} = {}) {
  const log: string[] = [];
  const phases: VoicePhase[] = [];
  let notice: VoiceNotice | null = null;
  let hear: (s: Float32Array) => void = () => undefined;
  let lose: () => void = () => undefined;
  let orderBytes = 0;
  const replies = [...(opts.replies ?? [{ text: "Tienes a Iris.", cards: [] }])];
  const answers = [...(opts.answers ?? [])];
  const deps: VoiceSessionDeps = {
    openMic: async (onSamples, onLost) => {
      if (opts.micError) throw opts.micError;
      log.push("mic on");
      hear = onSamples;
      lose = onLost;
      return { close: () => void log.push("mic off") };
    },
    order: async (wav, o) => {
      orderBytes = wav.byteLength;
      log.push(`order ${o.source} ${o.phrase}`);
      if (opts.orderError) throw opts.orderError;
      const forKira = opts.forKira ?? true;
      return { orderId: forKira ? "o-1" : null, text: forKira ? "qué tengo" : "", forKira };
    },
    ask: async (text, id) => {
      log.push(`ask ${text} ${id}`);
      return replies.shift() ?? null;
    },
    decide: async (id) => {
      log.push(`decide ${id}`);
      return answers.shift()!;
    },
    onCardClosed: () => void log.push("card closed"),
    speak: async (text) => {
      log.push(`say ${text.replace(/\n/g, " / ")}`);
      return true;
    },
    stopSpeaking: () => undefined,
    tone: () => undefined,
    phrases: { confirm: "¿Lo confirmo?", again: "Otra vez.", screen: "En la pantalla." },
    onChange: (s) => {
      if (phases[phases.length - 1] !== s.phase) phases.push(s.phase);
      notice = s.notice;
    },
    explain: (e) => ({ text: (e as Error).message }),
  };
  const session = new VoiceSession(deps);
  const settle = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  };
  const play = async (audio: Float32Array) => {
    for (let at = 0; at < audio.length; at += CHUNK) {
      hear(audio.subarray(at, at + CHUNK));
      await settle();
    }
  };
  const speakOrder = async () => {
    await play(quiet(0.3));
    await play(said(1, OTHER));
    await play(quiet(1.5));
  };
  return { session, log, phases, play, settle, speakOrder, lose: () => lose(), notice: () => notice, orderBytes: () => orderBytes };
}

const CARD = { id: "a-1", preview: "Mover a Iris.", byVoice: true };

async function conversation(profile: ReturnType<typeof buildWakeProfile>) {
  // tap() resolves when the order is over, so it is fed without waiting for it.
  const run = async (s: ReturnType<typeof makeSession>, steps: () => Promise<void>) => {
    void s.session.tap();
    await s.settle();
    await steps();
    await s.settle();
  };
  const ok = makeSession();
  await run(ok, ok.speakOrder);
  check("an order by tap", ok.log, ["mic on", "order tap false", "ask qué tengo o-1", "say Tienes a Iris.", "mic off"]);
  check("its phases", ok.phases, ["opening", "listening", "thinking", "speaking", "off"]);

  const silent = makeSession();
  await run(silent, () => silent.play(quiet(6.5)));
  check("silence sends nothing", [silent.log, silent.notice()], [["mic on", "mic off"], "not_heard"]);

  const cut = makeSession();
  await run(cut, async () => {
    await cut.play(quiet(0.3));
    await cut.play(said(0.8, OTHER));
    void cut.session.tap();
  });
  check("the second tap ends the order", cut.log[1], "order tap false");

  const cancelled = makeSession();
  await run(cancelled, async () => {
    await cancelled.play(said(0.8, OTHER));
    cancelled.session.cancel();
  });
  check("cancelled, nothing leaves the device", cancelled.log, ["mic on", "mic off"]);

  const broken = makeSession({ orderError: new Error("Sin órdenes") });
  await run(broken, broken.speakOrder);
  check("the server's words are shown", [broken.phases[broken.phases.length - 1], broken.notice()], ["off", { text: "Sin órdenes" }]);

  const noMic = makeSession({ micError: new Error("denied") });
  await run(noMic, async () => undefined);
  check("no microphone", [noMic.phases, noMic.notice()], [["opening", "off"], { text: "denied" }]);

  const lost = makeSession();
  await run(lost, async () => {
    await lost.play(said(0.5, OTHER));
    lost.lose();
  });
  check("headset gone: closed, and nothing sent", [lost.log, lost.notice()], [["mic on", "mic off"], "mic_lost"]);

  const yes = makeSession({ replies: [{ text: "x", cards: [CARD] }], answers: [{ decision: "approve", message: "Movida." }] });
  await run(yes, async () => {
    await yes.speakOrder();
    await yes.speakOrder();
  });
  check("a card, confirmed aloud", yes.log.slice(3), ["say Mover a Iris. / ¿Lo confirmo?", "decide a-1", "card closed", "say Movida.", "mic off"]);

  const mute = makeSession({ replies: [{ text: "x", cards: [CARD] }] });
  await run(mute, async () => {
    await mute.speakOrder();
    await mute.play(quiet(8.5));
  });
  check("silence is never a yes", [mute.log.some((l) => l.startsWith("decide")), mute.notice()], [false, "not_confirmed"]);

  const unclear: Answer = { decision: "unclear", message: null };
  const twice = makeSession({ replies: [{ text: "x", cards: [CARD] }], answers: [unclear, unclear] });
  await run(twice, async () => {
    await twice.speakOrder();
    await twice.speakOrder();
    await twice.speakOrder();
  });
  check("two unclear answers and it goes to the screen", twice.log.filter((l) => /^(say|decide)/.test(l)), [
    "say Mover a Iris. / ¿Lo confirmo?",
    "decide a-1",
    "say Otra vez.",
    "decide a-1",
    "say En la pantalla.",
  ]);

  const money = makeSession({ replies: [{ text: "x", cards: [{ ...CARD, byVoice: false }] }] });
  await run(money, money.speakOrder);
  check("with money in it: the screen, without listening", money.log.slice(3), ["say Mover a Iris. / En la pantalla.", "mic off"]);

  const button = makeSession({ replies: [{ text: "x", cards: [CARD] }] });
  await run(button, async () => {
    await button.speakOrder();
    button.session.cardAnswered();
  });
  check("answered with the button: stops listening", button.phases[button.phases.length - 1], "off");

  // Hands-free
  const wake = makeSession({ replies: [{ text: "¿Qué Carmen?", cards: [] }, { text: "Hecho.", cards: [] }] });
  await wake.session.startHandsFree(profile);
  await wake.play(quiet(1));
  await wake.play(said(0.8, OTHER));
  await wake.play(quiet(0.5));
  check("armed: other talk stays on the device", [wake.log, wake.phases], [["mic on"], ["opening", "armed"]]);
  await wake.play(said(0.8, PHRASE));
  await wake.play(said(0.8, OTHER));
  await wake.play(quiet(1.5));
  check("«Oye Kira» sends the order, with the phrase to be checked", wake.log.slice(1, 4), ["order wake true", "ask qué tengo o-1", "say ¿Qué Carmen?"]);
  check("the phrase itself is in the recording", wake.orderBytes() > samples(2.4) * 2, true);
  check("a question back is answered without the phrase", wake.phases[wake.phases.length - 1], "listening");
  await wake.speakOrder();
  check("and it goes back to waiting", [wake.log.slice(4), wake.phases[wake.phases.length - 1]], [["order wake false", "ask qué tengo o-1", "say Hecho."], "armed"]);
  wake.session.stop();
  check("off closes the microphone", [wake.log[wake.log.length - 1], wake.phases[wake.phases.length - 1]], ["mic off", "off"]);

  const notForKira = makeSession({ forKira: false });
  await notForKira.session.startHandsFree(profile);
  await notForKira.play(quiet(1));
  await notForKira.play(said(0.8, PHRASE));
  await notForKira.play(said(0.8, OTHER));
  await notForKira.play(quiet(1.5));
  check("not for Kira: not a word, still waiting", [notForKira.log, notForKira.phases.slice(-1), notForKira.notice()], [["mic on", "order wake true"], ["armed"], null]);
}

function wiring() {
  const root = path.join(__dirname, "..", "..");
  const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
  check("the browser lets our own pages use the microphone, and no one else's", /microphone=\(self\)/.test(read("next.config.js")), true);
  const es = JSON.parse(read("messages/es.json")).voice;
  const en = JSON.parse(read("messages/en.json")).voice;
  const keys = (o: any, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [p + k] : keys(v, `${p}${k}.`)));
  check("the same sentences in both languages", keys(en), keys(es));
  const asked = ["app/dashboard/copilot/voice-bar.tsx", "app/dashboard/copilot/use-voice-copilot.ts", "app/dashboard/settings/copiloto-voz/page.tsx", "components/voice/voice-this-device.tsx", "components/voice/voice-siri-keys.tsx"]
    .flatMap((f) => [...read(f).matchAll(/["']voice\.([\w.]+)["']/g)].map((m) => m[1]));
  check("every sentence asked for exists", asked.filter((k) => !keys(es).includes(k)), []);
}

async function main() {
  audioAndEndpoint();
  const profile = wakeWord();
  speech();
  preferences(profile);
  wiring();
  await conversation(profile);
  console.log(`voice: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}
void main();
