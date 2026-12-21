# Training «Oye Kira»

How `packages/frontend/public/voice/wake/oye-kira.onnx` is made. Nothing here runs in the app.

The model is a small classifier on top of openWakeWord's two feature models (Apache 2.0):
16 embeddings of 96 numbers (1,28 s of sound) in, a score from 0 to 1 out. It is trained only
on synthetic voices and generated noise, and checked on recordings it never saw.

## What it needs

- Docker, about 2 GB of disk for the image and 1 GB for the data. No graphics card.
- In a work folder **outside the repository** (`$W` below):
  - `scripts/`: a copy of this folder's `scripts/`.
  - `voices/`: the Piper voices, from https://huggingface.co/rhasspy/piper-voices (MIT):
    `es/es_ES/davefx/medium`, `es/es_ES/sharvard/medium`, `es/es_ES/carlfm/x_low`,
    `es/es_MX/ald/medium`, `es/es_MX/claude/high`, `es/es_AR/daniela/high`,
    `en/en_US/libritts_r/medium` (900 voices, made to say Spanish sounds). Each `.onnx`
    with its `.onnx.json`.
  - `base/`: `melspectrogram.onnx` and `embedding_model.onnx` from
    https://github.com/dscripka/openWakeWord/releases/tag/v0.5.1
  - `eval/real/*.wav`: real recordings of the phrase (the test page's «Descargar mis
    grabaciones»). People's voices: never in the repository, and only with their permission.
  - `eval/tts/*.wav`: other voices for checking, named `<voice>-wake-…`, `-wakecmd-…`
    (the phrase), `-h<n>-…` (half the phrase) and `-n<n>-…` (other sentences).

The openWakeWord wake-word models and its precomputed negative features are **not** used:
they are licensed for non-commercial use only.

## Steps

```sh
docker build -t kr-wakeword tools/wake-word-training
docker run --rm -v "$W:/w" kr-wakeword python /w/scripts/gen.py 1     # ~1 h: phrases, near phrases, short talk, noise
docker run --rm -v "$W:/w" kr-wakeword python /w/scripts/gen2.py 30   # ~1,5 h: long salon talk, every window
docker run --rm -v "$W:/w" kr-wakeword python /w/scripts/gen3.py 24   # ~40 min: built sentences and made-up words
node tools/wake-word-training/scripts/get-noise.mjs "$W/noise"           # ~160 MB of CC0 sounds from Freesound
docker run --rm -v "$W:/w" kr-wakeword python /w/scripts/gen4.py 1    # ~1 h: real noise, from further away, the test page clips
docker run --rm -v "$W:/w" kr-wakeword python /w/scripts/train.py 12000
docker run --rm -v "$W:/w" kr-wakeword python /w/scripts/evaluate.py 0.8 2   # threshold, steps in a row (HI=0.95 in the environment: or one step that high)
cp "$W/data/oye_kira.onnx" packages/frontend/public/voice/wake/oye-kira.onnx
```

| Script | What |
| --- | --- |
| `texts.py` | What is said: the phrase, what sounds like it («Oye», «Kira», «Hola, Kira», «Oye, mira»…), salon talk |
| `augment.py` | A clean voice made to sound like a salon: another microphone, a room, a hairdryer, music, people talking |
| `feats.py` | The openWakeWord front end, as the browser runs it |
| `gen.py`, `gen2.py`, `gen3.py` | The training examples, as features |
| `get-noise.mjs` | Real noise (vacuum cleaners, hairdryers, people talking), CC0 only, with a `manifest.json` of where each came from |
| `gen4.py` | Round 2: the phrase and the rest over real noise and from 1-2 m; the test page clips 01-16 of `eval/real2` (17-30 stay for testing) |
| `train.py` | The classifier; exports `data/oye_kira.onnx` |
| `evaluate.py` | Each recording as a stream, as the browser hears it: reached the threshold or not |

`lib/voice/wake-model.ts` must keep computing the features the same way as `feats.py`.

## Where it stands (21 December 2026, round 2)

Threshold 0,8 for two steps in a row, or one step at 0,95 (`lib/voice/wake-model.ts`).
One person's real test with a vacuum cleaner and people talking (clips 17-30, never trained on),
through the browser code: 9 of 13 heard (8 with round 1); the clip that went off by itself no
longer does. 15/15 quiet real takes. Synthetic sentences that are not the phrase: 0 of 195 set it
off (7 with round 1). Windows' voices: 27 of 90 heard (20 with round 1).

Still weak: the phrase under loud conversation (2 of the 13 never score), and other people's voices.
Next: recordings from 3-5 more people with the test page, in a real salon, and the `-sola-` clips.
