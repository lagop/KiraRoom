import { AudioHistory, encodeWav, joinSamples, levelDb } from "./audio";
import { EndpointDetector } from "./endpoint";
import { Microphone, MicError, listMicrophones } from "./mic";
import { speak, unlockSpeech } from "./speak";
import { playTone, unlockTones } from "./tone";
import { WAKE_SAMPLES_NEEDED, WakeWordDetector, buildWakeProfile, outlierTake, sampleProblem, takeSpread } from "./wake-word";
import { plainSpeech } from "./voice";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => $<HTMLButtonElement>(id);
const say = (id: string, text: string) => {
  $(id).textContent = text;
};

const PHRASES = [
  "Mueve la cita de Carmen Ruiz de hoy a las cinco y media",
  "Apunta la fórmula de Nerea: seis punto tres con siete punto uno, oxidante de veinte volúmenes, treinta y cinco minutos",
  "¿Qué le hice a Marta Ibáñez la última vez?",
  "Dale cita a Aitana el jueves a las once para balayage y matiz con Noelia",
  "Cancela la cita de Ainhoa Etxeberria de mañana",
  "¿Cuántas cajas de Wella Koleston quedan?",
];
const TERMS =
  "Carmen Ruiz, Nerea, Marta Ibáñez, Aitana, Noelia, Ainhoa Etxeberria, balayage, matiz, oxidante, Wella Koleston, Olaplex, Schwarzkopf, Kira";

const PROBLEMS: Record<string, string> = {
  denied: "No has dado permiso para usar el micrófono. Cámbialo en los ajustes del navegador.",
  missing: "No se encuentra ningún micrófono.",
  busy: "Otra aplicación está usando el micrófono.",
  unsupported: "Este navegador no puede usar el micrófono desde una página.",
  insecure: "El micrófono solo funciona con https.",
  failed: "No se ha podido abrir el micrófono.",
};

interface Capture {
  chunks: Float32Array[];
  end: EndpointDetector;
  done: (audio: Float32Array | null) => void;
}

let mic: Microphone | null = null;
let recordings: Float32Array[] = [];
let detector: WakeWordDetector | null = null;
let listening = false;
let heardMs = 0;
let noiseDb: number | null = null;
let closest: number | null = null;
/** What the teaching measured, for the summary: how far apart the takes were and the threshold. */
let taught = "";
let capture: Capture | null = null;
let providers: string[] = [];
const counts = { hits: 0, false: 0, missed: 0, repeated: 0 };
/** Each hit and each miss, with how far it was, for the summary. */
const events: string[] = [];
const num = (d: number) => (Number.isFinite(d) ? d.toFixed(2).replace(".", ",") : "—");
let threshold = 0;
let shownAt = 0;
const history = new AudioHistory(6);
/** What was heard around each hit and miss, to download with the takes. */
const clips: { name: string; audio: Float32Array }[] = [];
const MAX_CLIPS = 30;
function keepClip(name: string): void {
  if (clips.length >= MAX_CLIPS) return;
  clips.push({ name: `${String(clips.length + 1).padStart(2, "0")}-${name}.wav`, audio: history.last(6) });
}
const tests: string[] = [];
const spoken = { load: "probando", afterTap: "sin probar" };

function paint(): void {
  const on = mic !== null;
  button("mic").disabled = on;
  button("mic-off").disabled = !on;
  button("teach").disabled = !on || capture !== null || recordings.length >= WAKE_SAMPLES_NEEDED;
  say("teach", `Grabar «Oye Kira» (${recordings.length} de ${WAKE_SAMPLES_NEEDED})`);
  button("forget").disabled = recordings.length === 0;
  button("download").disabled = recordings.length === 0 && clips.length === 0;
  button("listen").disabled = !on || !detector;
  say("listen", listening ? "Dejar de escuchar" : "Escuchar");
  button("missed").disabled = !listening;
  button("false").disabled = counts.hits <= counts.false;
  button("record").disabled = !on || capture !== null || providers.length === 0;
  say("w-time", `${(heardMs / 60_000).toFixed(1)} min`);
  say("w-hits", counts.repeated ? `${counts.hits} (${counts.repeated} a la segunda)` : String(counts.hits));
  say("w-recent", detector && listening ? `${num(detector.recentBest)} (salta por debajo de ${num(threshold)})` : "—");
  say("w-false", String(counts.false));
  say("w-missed", String(counts.missed));
  say("w-near", closest === null ? "—" : `${Math.round((1 - closest) * 100)} % (0 % = por los pelos)`);
  say("w-noise", noiseDb === null ? "—" : `${Math.round(noiseDb)} dB`);
  $<HTMLTextAreaElement>("summary").value = [
    `Fecha: ${new Date().toLocaleString("es-ES")}`,
    `Dispositivo: ${navigator.userAgent}`,
    `Micrófono: ${mic?.label || "apagado"}${mic ? ` (filtros: ${mic.filters})` : ""}`,
    `Oye Kira aprendida: ${taught || "todavía no"}`,
    `Oye Kira, cada vez: ${events.join(" · ") || "nada aún"}`,
    `Oye Kira: ha saltado ${counts.hits} veces en ${(heardMs / 60_000).toFixed(1)} min; sola ${counts.false}; no oída ${counts.missed}; ruido ${noiseDb === null ? "?" : Math.round(noiseDb)} dB`,
    `Hablar al abrir: ${spoken.load}. Tras un toque: ${spoken.afterTap}`,
    ...tests,
  ].join("\n");
}


function onSamples(samples: Float32Array): void {
  const db = levelDb(samples);
  $<HTMLMeterElement>("level").value = Math.max(0, db + 60);
  noiseDb = noiseDb === null ? db : db < noiseDb ? noiseDb + (db - noiseDb) * 0.3 : noiseDb + 0.02;
  history.push(samples);
  if (capture) {
    capture.chunks.push(samples);
    const state = capture.end.push(samples);
    if (state === "ended" || state === "too_long" || state === "no_speech") {
      const { chunks, done } = capture;
      capture = null;
      done(state === "no_speech" ? null : joinSamples(chunks));
    }
    return;
  }
  if (!listening || !detector) return;
  heardMs += (samples.length / 16_000) * 1000;
  const hit = detector.push(samples);
  if (!hit) {
    if (performance.now() - shownAt < 300) return;
    shownAt = performance.now();
    say("w-recent", `${num(detector.recentBest)} (salta por debajo de ${num(threshold)})`);
    return;
  }
  counts.hits += 1;
  if (hit.repeated) counts.repeated += 1;
  closest = hit.closeness;
  events.push(`oída ${num(hit.distance)}${hit.repeated ? " a la segunda" : ""}`);
  setTimeout(() => keepClip(`oida-${num(hit.distance)}`), 400);
  // One sound for the whole visit, started by the tap on Escuchar: a desktop
  // browser keeps quiet a sound that no tap started.
  playTone("end");
  navigator.vibrate?.(80);
  const heard = $("heard");
  heard.textContent = `Te ha oído (${new Date().toLocaleTimeString("es-ES")})`;
  heard.classList.remove("flash");
  void heard.offsetWidth;
  heard.classList.add("flash");
  paint();
}

const record = (noSpeechMs = 5000) =>
  new Promise<Float32Array | null>((done) => {
    capture = { chunks: [history.last(0.3)], end: new EndpointDetector({ noSpeechMs }, noiseDb), done };
    paint();
  });

function closeMic(): void {
  mic?.close();
  mic = null;
  listening = false;
  const open = capture;
  capture = null;
  open?.done(null);
  $<HTMLMeterElement>("level").value = 0;
  paint();
}

async function openMic(deviceId: string | null): Promise<void> {
  closeMic();
  say("mic-name", "Abriendo…");
  try {
    mic = await Microphone.open({
      deviceId,
      workletUrl: "capture-worklet.js",
      filters: !$<HTMLInputElement>("raw").checked,
      onSamples,
      onLost: () => {
        closeMic();
        say("mic-name", "El micrófono se ha desconectado.");
      },
    });
    say("mic-name", `En uso: ${mic.label || "micrófono sin nombre"}`);
    const list = await listMicrophones();
    const select = $<HTMLSelectElement>("devices");
    select.replaceChildren(...list.map((d) => new Option(d.label, d.id, false, d.label === mic?.label)));
    select.disabled = list.length < 2;
  } catch (error) {
    say("mic-name", PROBLEMS[error instanceof MicError ? error.problem : "failed"]);
  }
  paint();
}

$("mic").addEventListener("click", () => void openMic(null));
$("mic-off").addEventListener("click", () => {
  closeMic();
  say("mic-name", "Apagado.");
});
$("devices").addEventListener("change", (e) => void openMic((e.target as HTMLSelectElement).value));
$("raw").addEventListener("change", () => {
  if (mic) void openMic($<HTMLSelectElement>("devices").value || null);
});

$("teach").addEventListener("click", async () => {
  say("teach-note", "Di «Oye Kira»…");
  const audio = await record();
  const problem = audio ? sampleProblem(audio) : null;
  if (!audio) say("teach-note", "No se ha oído nada. Prueba otra vez.");
  else if (problem === "too_short") say("teach-note", "Demasiado corta. Di «Oye Kira» entera.");
  else if (problem === "too_long") say("teach-note", "Demasiado larga. Di solo «Oye Kira».");
  else {
    recordings.push(audio);
    const odd = recordings.length >= WAKE_SAMPLES_NEEDED ? outlierTake(recordings) : null;
    const spread = takeSpread(recordings).map((d) => d.toFixed(1).replace(".", ",")).join(" · ");
    if (odd !== null) {
      recordings.splice(odd, 1);
      say("teach-note", `La vez ${odd + 1} ha sonado distinta de las demás (distancias ${spread}). Dila una vez más.`);
    } else if (recordings.length < WAKE_SAMPLES_NEEDED) say("teach-note", "Bien. Otra vez.");
    else {
      const profile = buildWakeProfile(recordings);
      detector = new WakeWordDetector(profile);
      threshold = profile.threshold;
      taught = `distancias entre las veces ${spread}; umbral ${profile.threshold.toFixed(2).replace(".", ",")}`;
      say("teach-note", `Aprendida (${taught}). Toca Escuchar.`);
    }
  }
  paint();
});
$("download").addEventListener("click", () => {
  const files = [
    ...recordings.map((audio, i) => ({ name: `vez-${i + 1}.wav`, data: new Uint8Array(encodeWav(audio)) })),
    ...clips.map((c) => ({ name: c.name, data: new Uint8Array(encodeWav(c.audio)) })),
    { name: "resumen.txt", data: new TextEncoder().encode($<HTMLTextAreaElement>("summary").value) },
  ];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([zip(files)], { type: "application/zip" }));
  link.download = `oye-kira-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}.zip`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
});

/** A .zip without compression: what the download needs and nothing more. */
function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (data: Uint8Array) => {
    let c = 0xffffffff;
    for (const byte of data) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = new TextEncoder().encode(file.name);
    const crc = crc32(file.data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, file.data.length, true);
    head.setUint32(22, file.data.length, true);
    head.setUint16(26, name.length, true);
    parts.push(new Uint8Array(head.buffer), name, file.data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, file.data.length, true);
    entry.setUint32(24, file.data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + file.data.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

$("forget").addEventListener("click", () => {
  recordings = [];
  clips.length = 0;
  detector = null;
  taught = "";
  listening = false;
  say("teach-note", "");
  paint();
});
$("listen").addEventListener("click", () => {
  listening = !listening;
  unlockTones();
  if (listening) playTone("start");
  detector?.reset();
  paint();
});
$("missed").addEventListener("click", () => {
  counts.missed += 1;
  events.push(`no oída, lo más cerca ${num(detector?.recentBest ?? Infinity)}`);
  keepClip(`no-oida-${num(detector?.recentBest ?? Infinity)}`);
  paint();
});
$("false").addEventListener("click", () => {
  counts.false += 1;
  events.push("la anterior saltó sola");
  paint();
});

$("speak").addEventListener("click", () => {
  say("speak-note", "Espera cinco segundos sin tocar nada…");
  unlockSpeech();
  setTimeout(async () => {
    const ok = await speak("Hola. Tu próxima clienta es Carmen, a las cinco y media.", "es-ES");
    spoken.afterTap = ok ? "sí" : "no";
    say("speak-note", ok ? "El navegador dice que ha hablado. ¿Lo has oído?" : "El navegador no ha dejado hablar a la página.");
    paint();
  }, 5000);
});

/** The share of the words asked for that came back, in order. Numbers written in digits count as missed: read the text too. */
function wordsRight(wanted: string, got: string): number {
  const a = plainSpeech(wanted).split(" ");
  const b = plainSpeech(got).split(" ");
  let row: number[] = new Array(b.length + 1).fill(0);
  for (const word of a) {
    const next = [0];
    b.forEach((other, j) => next.push(word === other ? row[j] + 1 : Math.max(row[j + 1], next[j])));
    row = next;
  }
  return row[b.length] / a.length;
}

$("record").addEventListener("click", async () => {
  const phrase = $<HTMLSelectElement>("phrase").value;
  say("results", "Lee la frase…");
  const audio = await record(8000);
  if (!audio) {
    say("results", "No se ha oído nada.");
    return paint();
  }
  say("results", "Transcribiendo…");
  const query = new URLSearchParams();
  for (const term of $<HTMLTextAreaElement>("terms").value.split(",")) if (term.trim()) query.append("term", term.trim());
  const answer = await fetch(`transcribe?${query}`, {
    method: "POST",
    headers: { "Content-Type": "audio/wav" },
    body: encodeWav(audio),
  })
    .then((r) => r.json())
    .catch(() => ({ error: "No hay conexión." }));
  if (answer.error) say("results", answer.error);
  else
    $("results").replaceChildren(
      ...answer.results.map((r: { name: string; ms: number; text?: string; error?: string }) => {
        const right = r.text === undefined ? null : Math.round(wordsRight(phrase, r.text) * 100);
        const box = document.createElement("div");
        box.className = "result";
        const name = document.createElement("strong");
        name.textContent = `${r.name} · ${(r.ms / 1000).toFixed(1)} s`;
        const score = document.createElement("span");
        score.className = right !== null && right >= 95 ? "ok" : "bad";
        score.textContent = right === null ? "" : ` (${right} % de las palabras)`;
        box.append(name, r.error ?? r.text ?? "", score);
        tests.push(`${r.name}, ${r.ms} ms, ${right === null ? "error" : `${right} %`}: ${r.text ?? r.error}`);
        return box;
      }),
    );
  paint();
});

$("copy").addEventListener("click", async () => {
  paint();
  const summary = $<HTMLTextAreaElement>("summary");
  try {
    await navigator.clipboard.writeText(summary.value);
    say("copy", "Copiado");
  } catch {
    summary.select();
  }
});

$("phrase").replaceChildren(...PHRASES.map((p) => new Option(p, p)));
$<HTMLTextAreaElement>("terms").value = TERMS;
void fetch("providers")
  .then((r) => r.json())
  .then((r: { available: string[] }) => {
    providers = r.available;
    say(
      "providers",
      providers.length
        ? `Se compara: ${providers.join(", ")}.`
        : "Todavía no hay ninguna clave de proveedor puesta. Lo demás se puede probar.",
    );
    paint();
  })
  .catch(() => say("providers", "No hay conexión con la página de prueba."));
void speak("Prueba de voz.", "es-ES").then((ok) => {
  spoken.load = ok ? "sí" : "no";
  say("speak-load", ok ? "ha podido" : "no ha podido, hace falta un toque");
  paint();
});
setInterval(() => listening && paint(), 2000);
paint();
