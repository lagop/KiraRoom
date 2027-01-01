// Puts onnxruntime-web's browser files next to the «Oye Kira» models (public/voice/wake/),
// so lib/voice/wake-model.ts loads them as static files, outside the bundle. Runs before
// `next dev` and `next build`; the copies are not committed (.gitignore).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.resolve(here, "../public/voice/wake");
// The package exposes no package.json; its main entry sits in dist/.
const dist = path.dirname(createRequire(import.meta.url).resolve("onnxruntime-web"));
const files = ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"];

fs.mkdirSync(target, { recursive: true });
for (const file of files) fs.copyFileSync(path.join(dist, file), path.join(target, file));
console.log(`onnxruntime-web → public/voice/wake (${files.length} files)`);
