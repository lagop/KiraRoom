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
docker run --rm -e PEAK_MODEL=/w/data/oye_kira_v2.onnx -v "$W:/w" kr-wakeword python /w/scripts/gen5.py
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
| `gen5.py` | Round 3: the second real test (`eval/real3`), even clips; what went off by itself becomes a negative |
| `gen6.py` | Round 4 (tried, not kept): «Oye» + names like «Pilar», and the evening tests (`eval/real4`, `eval/real5`), even clips |
| `grid2.py` | Rules side by side on `eval/real4` and `eval/real5` (`ODD=1`: only the clips no round trained on) |
| `margin.py` | How much louder each real phrase and false alarm was than the 2 s before it (the near-voice check) |
| `eval3.py`, `grid.py` | The real tests the model never saw, and several rules side by side |
| `gen4.py` | Round 2: the phrase and the rest over real noise and from 1-2 m; the test page clips 01-16 of `eval/real2` (17-30 stay for testing) |
| `train.py` | The classifier; exports `data/oye_kira.onnx` |
| `evaluate.py` | Each recording as a stream, as the browser hears it: reached the threshold or not |

`lib/voice/wake-model.ts` must keep computing the features the same way as `feats.py`.

## Where it stands (21 December 2026, evening)

Model round 3, threshold 0,95 for three steps in a row. Two more tests the same evening (computer,
and an Android phone; a salon video from YouTube playing behind): at 0,8 for two steps the model
went off by itself about once a minute, from other voices over the noise and from «Oye, Pilar».
On the clips no round trained on (47 phrases, 13 false alarms): 0,8 x2 hears 42 and lets 8 through;
0,95 x3 hears 37 and lets 4 through; quiet takes stay 15/15. Round 4 (more false alarms, «Oye» +
names) did no better (37 and 3 at 0,8 x2) and was less sure in quiet (3 of 15 takes at 0,73-0,82),
so it was not kept. The phrase said by other voices is now rarely heard (Windows voices: 0 of 15).

## Earlier (21 December 2026, round 3)

At the time: threshold 0,8 for two steps in a row. A single very high step also
counting was tried and dropped: in a real test it doubled the false alarms.

Two real tests by one person, wired headset, vacuum cleaner and people talking. On the clips no
round trained on (28 with the phrase, 4 that went off by itself; average of 3 step alignments):

| Round | Heard | Went off by itself |
| --- | --- | --- |
| 1 (synthetic only) | 16,7 of 28 | 2 of 4 |
| 2 (+ real noise) | 22 of 28 | 2 of 4 |
| 3 (+ the user's false alarms) | 23,7 of 28 | 1 of 4 |

Synthetic sentences that are not the phrase: 0 of 195 set it off; quiet real takes 15/15.
Every miss and false alarm happened with loud noise: a hairdryer or loud conversation. The false
alarms came from other voices over that noise, not from «Oye», «Mira» and the like (the user's
correction). Other voices are also heard poorly (Windows' voices: 8 of 90). Numbers this small
only show a direction.

The near-voice check in `wake-model.ts` (the phrase must be louder than the 2 s before it) is
built but off: without a headset the user's voice and the voices around reach the microphone at
much the same level, so it cost 3 of 61 real phrases and stopped nothing the model let through.
With a headset microphone the wearer should stand far above everything else; the test page
writes the margin of each hit, to choose the threshold from such a test.

For the salon: a headset microphone for hands-free use, and the hairdryer off for a moment (or a
tap on the microphone button) when it is loud.

Next: recordings from 3-5 more people with the test page, in a real salon, phrase and near phrases.
