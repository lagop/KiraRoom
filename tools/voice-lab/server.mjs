// The voice test page: static files and one endpoint that sends a recording to each provider.
// No dependencies, no database, nothing stored. See README.md.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "dist");
const password = process.env.VOICE_LAB_PASSWORD ?? "";
if (password.length < 10) {
  console.error("VOICE_LAB_PASSWORD is required (10 characters or more).");
  process.exit(1);
}
const MAX_BYTES = 1_100_000; // 30 s of 16 kHz mono WAV and a bit
const MAX_RUNS = 300;
let runs = 0;

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".onnx": "application/octet-stream",
};
// The «Oye Kira» runtime and models (15 MB) are kept by the browser; the page itself never.
const kept = new Set([".mjs", ".wasm", ".onnx"]);

const digest = (text) => crypto.createHash("sha256").update(text).digest();
const authorised = (req) => {
  const [scheme, value] = (req.headers.authorization ?? "").split(" ");
  if (scheme !== "Basic" || !value) return false;
  const given = Buffer.from(value, "base64").toString("utf8").split(":").slice(1).join(":");
  return crypto.timingSafeEqual(digest(given), digest(password));
};

const form = (wav, fields) => {
  const data = new FormData();
  data.append("file", new Blob([wav], { type: "audio/wav" }), "orden.wav");
  for (const [key, value] of fields) data.append(key, value);
  return data;
};

const openAiStyle = (url, fields) => async (key, wav, terms) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form(wav, fields(terms)),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, text: body?.text };
};

const providers = {
  deepgram: {
    key: process.env.DEEPGRAM_API_KEY,
    run: async (key, wav, terms) => {
      const query = new URLSearchParams({ model: "nova-3", language: "es", smart_format: "true", mip_opt_out: "true" });
      terms.forEach((term) => query.append("keyterm", term));
      const res = await fetch(`https://api.eu.deepgram.com/v1/listen?${query}`, {
        method: "POST",
        headers: { Authorization: `Token ${key}`, "Content-Type": "audio/wav" },
        body: wav,
        signal: AbortSignal.timeout(20_000),
      });
      const body = await res.json().catch(() => null);
      return { ok: res.ok, status: res.status, text: body?.results?.channels?.[0]?.alternatives?.[0]?.transcript };
    },
  },
  groq: {
    key: process.env.GROQ_API_KEY,
    run: openAiStyle("https://api.groq.com/openai/v1/audio/transcriptions", (terms) => [
      ["model", "whisper-large-v3"],
      ["language", "es"],
      ["prompt", terms.join(", ")],
    ]),
  },
  mistral: {
    key: process.env.MISTRAL_API_KEY,
    run: openAiStyle("https://api.mistral.ai/v1/audio/transcriptions", (terms) => [
      ["model", "voxtral-mini-latest"],
      ["language", "es"],
      ...terms.map((term) => ["context_bias", term]),
    ]),
  },
};
const available = Object.keys(providers).filter((name) => providers[name].key);

const readBody = async (req) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
};

const transcribe = async (req, res, url) => {
  if (runs >= MAX_RUNS) return json(res, 429, { error: "Se ha llegado al máximo de pruebas de transcripción." });
  const wav = await readBody(req);
  if (!wav) return json(res, 413, { error: "La grabación es demasiado larga." });
  if (wav.toString("latin1", 0, 4) !== "RIFF") return json(res, 400, { error: "No es una grabación válida." });
  runs += 1;
  const terms = url.searchParams.getAll("term").map((t) => t.trim().slice(0, 60)).filter(Boolean).slice(0, 50);
  const results = await Promise.all(
    available.map(async (name) => {
      const started = performance.now();
      const result = await providers[name].run(providers[name].key, wav, terms).catch(() => ({ ok: false, status: 0 }));
      const ms = Math.round(performance.now() - started);
      if (!result.ok) return { name, ms, error: `Ha fallado (${result.status || "sin respuesta"})` };
      return { name, ms, text: result.text ?? "" };
    }),
  );
  return json(res, 200, { results });
};

const server = http.createServer(async (req, res) => {
  try {
    if (!authorised(req)) {
      res.writeHead(401, {
        "WWW-Authenticate": 'Basic realm="Prueba de voz", charset="UTF-8"',
        "Content-Type": "text/plain; charset=utf-8",
      });
      return res.end("Hace falta la contraseña.");
    }
    const url = new URL(req.url, "http://localhost");
    if (req.method === "POST" && url.pathname === "/transcribe") return await transcribe(req, res, url);
    if (req.method !== "GET") return json(res, 405, { error: "No disponible." });
    if (url.pathname === "/providers") return json(res, 200, { available });
    const name = url.pathname === "/" ? "index.html" : path.basename(url.pathname);
    const file = path.join(dist, name);
    if (!types[path.extname(name)] || !fs.existsSync(file)) return json(res, 404, { error: "No existe." });
    res.writeHead(200, {
      "Content-Type": types[path.extname(name)],
      "Cache-Control": kept.has(path.extname(name)) ? "private, max-age=86400" : "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(), geolocation=(), microphone=(self)",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    });
    fs.createReadStream(file).pipe(res);
  } catch {
    if (!res.headersSent) json(res, 500, { error: "Algo ha fallado." });
  }
});
server.listen(Number(process.env.PORT) || 4173, () =>
  console.log(`Voice test page ready. Providers: ${available.join(", ") || "none"}`),
);
