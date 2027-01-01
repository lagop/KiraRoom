# «Oye Kira» models

Loaded by `lib/voice/wake-model.ts` when hands-free is switched on.

| File | What | Licence |
| --- | --- | --- |
| `melspectrogram.onnx` | Sound to mel bands: a fixed calculation, no trained weights. From openWakeWord v0.5.1 | Apache 2.0, the repository's licence (the file carries none of its own) |
| `embedding_model.onnx` | Mel bands to 96 numbers every 80 ms; Google's speech_embedding, converted by openWakeWord v0.5.1 | Apache 2.0 |
| `oye-kira.onnx` | Ours: is it «Oye Kira»? Trained with `tools/wake-word-training` | KiraRoom |
| `ort*` | onnxruntime-web, copied here by `scripts/copy-wake-runtime.mjs` (not committed) | MIT, © Microsoft |

Source of the first two: https://github.com/dscripka/openWakeWord/releases/tag/v0.5.1
(licence: https://github.com/dscripka/openWakeWord/blob/main/LICENSE). openWakeWord's own
wake-word models are not used: they are licensed for non-commercial use only.
