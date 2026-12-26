// Copies the panel's own voice code into dist/, compiled for the browser. Nothing is bundled.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const ts = createRequire(import.meta.url)("typescript");
const out = path.join(here, "dist");

const modules = {
  audio: "packages/frontend/lib/voice/audio.ts",
  endpoint: "packages/frontend/lib/voice/endpoint.ts",
  "wake-model": "packages/frontend/lib/voice/wake-model.ts",
  mic: "packages/frontend/lib/voice/mic.ts",
  speak: "packages/frontend/lib/voice/speak.ts",
  tone: "packages/frontend/lib/voice/tone.ts",
  voice: "packages/shared/src/types/voice.ts",
  lab: "tools/voice-lab/src/lab.ts",
};

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const [name, file] of Object.entries(modules)) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2020 },
  });
  fs.writeFileSync(path.join(out, `${name}.js`), outputText.replace(/from "\.\/([\w-]+)"/g, 'from "./$1.js"'));
}
fs.copyFileSync(path.join(here, "src/index.html"), path.join(out, "index.html"));
fs.copyFileSync(path.join(root, "packages/frontend/public/voice/capture-worklet.js"), path.join(out, "capture-worklet.js"));
// «Oye Kira»: the models and onnxruntime-web, as the panel serves them from public/voice/wake/.
const wake = path.join(root, "packages/frontend/public/voice/wake");
if (!fs.existsSync(path.join(wake, "ort.wasm.min.mjs"))) {
  console.error("Run node packages/frontend/scripts/copy-wake-runtime.mjs first.");
  process.exit(1);
}
for (const file of fs.readdirSync(wake)) if (/\.(onnx|mjs|wasm)$/.test(file)) fs.copyFileSync(path.join(wake, file), path.join(out, file));
console.log(`Built ${Object.keys(modules).length} modules into ${path.relative(root, out)}`);
