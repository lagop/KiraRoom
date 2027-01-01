"""Makes the training set: features of thousands of «Oye Kira» and of everything that is not it.

python gen.py <scale>   (1 = full size; 0.05 for a quick check)
Writes data/pos.npy and data/neg.npy (n, 16, 96) float16, and a few sample .wav files.
"""
import json
import random
import sys
import warnings
from multiprocessing import Pool

warnings.filterwarnings("ignore")
import numpy as np
import soundfile as sf
from scipy import signal

sys.path.insert(0, "/w/scripts")
import augment
import feats
import texts

SCALE = float(sys.argv[1]) if len(sys.argv) > 1 else 1.0
SPANISH = ["es_ES-davefx-medium", "es_ES-sharvard-medium", "es_ES-carlfm-x_low", "es_MX-ald-medium",
           "es_MX-claude-high", "es_AR-daniela-high"]
ENGLISH = "en_US-libritts_r-medium"

_voices = {}


def voice(name):
    from piper_tts import PiperVoice
    if name not in _voices:
        _voices.clear()
        _voices[name] = PiperVoice.load(f"/w/voices/{name}.onnx")
    return _voices[name]


def speakers(name):
    with open(f"/w/voices/{name}.onnx.json") as f:
        return max(1, json.load(f).get("num_speakers", 1))


def synth(name, text, rng, speaker=None, phonemes=False):
    from piper_tts import SynthesisConfig
    v = voice(name)
    cfg = SynthesisConfig(speaker_id=speaker, length_scale=rng.uniform(0.75, 1.35),
                          noise_scale=rng.uniform(0.4, 1.0), noise_w_scale=rng.uniform(0.5, 1.1))
    said = f"[[ {text} ]]" if phonemes else text
    a = np.concatenate([c.audio_float_array for c in v.synthesize(said, cfg)])
    a = signal.resample_poly(a, 160, int(v.config.sample_rate / 100)).astype(np.float32)
    # Piper leaves silence around the words: keep only the voice.
    level = np.convolve(a ** 2, np.ones(160) / 160, "same")
    on = np.where(level > level.max() * 1e-3)[0]
    return a[max(0, on[0] - 160): on[-1] + 160] if len(on) else a


def job(args):
    name, kind, count, seed = args
    rng = random.Random(seed)
    nrng = np.random.default_rng(seed)
    nspk = speakers(name)
    english = name == ENGLISH
    talk = []
    if not english:  # this voice's own chatter, for babble and for what comes before the phrase
        for _ in range(3):
            talk.append(synth(name, texts.long_talk(rng, 3), rng, speaker=rng.randrange(nspk) if nspk > 1 else None))
    out, samples = [], []
    for i in range(count):
        spk = rng.randrange(nspk) if nspk > 1 else None
        if kind == "pos":
            x = synth(name, rng.choice(texts.WAKE_PHONEMES if english else texts.WAKE_TEXT), rng, spk, english)
            if talk and rng.random() < 0.3:  # said right after something else
                lead = talk[rng.randrange(len(talk))]
                start = rng.randrange(max(1, len(lead) - 16000))
                x = np.concatenate([lead[start:start + 16000], np.zeros(int(16000 * rng.uniform(0.05, 0.4)), np.float32), x])
            clip = augment.salon(x, nrng, talk, feats.CLIP)
        elif kind == "near":
            x = synth(name, rng.choice(texts.NEAR_PHONEMES if english else texts.NEAR_TEXT), rng, spk, english)
            clip = augment.salon(x, nrng, talk, feats.CLIP, tail=(0.0, 0.6))
        elif kind == "talk":
            if english:
                x = synth(name, " ".join(rng.sample(texts.EN_SENTENCES, 2)), rng, spk)
            else:
                x = synth(name, texts.long_talk(rng, 2), rng, spk)
            cut = rng.randrange(max(1, len(x) - feats.CLIP // 2))  # any moment of a sentence
            clip = augment.salon(x[: cut + feats.CLIP], nrng, talk, feats.CLIP, tail=(0.0, 0.8))
        else:  # noise only
            n = feats.CLIP
            clip = augment.background(n, nrng, talk) * 10 ** (nrng.uniform(-45, -10) / 20)
            clip = np.clip(clip, -1, 1).astype(np.float32)
        out.append(feats.clip_features(clip))
        if i < 2:
            samples.append(clip)
    for k, s in enumerate(samples):
        sf.write(f"/w/data/samples/{kind}-{name}-{seed}-{k}.wav", s, 16000)
    return kind, np.array(out)


def main():
    import os
    os.makedirs("/w/data/samples", exist_ok=True)
    n = lambda base: max(2, int(base * SCALE))
    jobs = []
    seed = 1
    for name in SPANISH:
        for kind, per in (("pos", 420), ("near", 260), ("talk", 380)):
            for _ in range(4):
                jobs.append((name, kind, n(per // 4), seed)); seed += 1
    for kind, per in (("pos", 2600), ("near", 1300), ("talk", 500)):
        for _ in range(16):
            jobs.append((ENGLISH, kind, n(per // 16), seed)); seed += 1
    for _ in range(8):
        jobs.append((SPANISH[0], "noise", n(250), seed)); seed += 1
    random.Random(0).shuffle(jobs)
    got = {"pos": [], "near": [], "talk": [], "noise": []}
    with Pool(7) as pool:
        for i, (kind, x) in enumerate(pool.imap_unordered(job, jobs)):
            got[kind].append(x)
            print(f"{i + 1}/{len(jobs)} {kind} {len(x)}", flush=True)
    pos = np.concatenate(got["pos"])
    neg = np.concatenate(got["near"] + got["talk"] + got["noise"])
    kinds = np.concatenate([np.full(sum(len(a) for a in got[k]), j) for j, k in enumerate(["near", "talk", "noise"])])
    np.save("/w/data/pos.npy", pos)
    np.save("/w/data/neg.npy", neg)
    np.save("/w/data/neg_kind.npy", kinds)
    print("pos", pos.shape, "neg", neg.shape, {k: sum(len(a) for a in v) for k, v in got.items()})


if __name__ == "__main__":
    main()
