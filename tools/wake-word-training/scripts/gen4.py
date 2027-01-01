"""Round 2: real noise (vacuum, dryer, crowds; CC0 from Freesound), the phrase from further away,
and the first real test with noise (eval/real2, clips 01-16 only: 17-30 stay for the test).

python gen4.py <scale>   -> data/pos4.npy, data/pos_real.npy, data/neg4.npy, data/hard_neg.npy
"""
import glob
import os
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
from gen import ENGLISH, SPANISH, speakers, synth

OUT = os.environ.get("OUT", "/w/data")
SCALE = float(sys.argv[1]) if len(sys.argv) > 1 else 1.0
SR = 16000
TRAIN_CLIPS = [f"{i:02d}" for i in range(1, 17)]

_bank = None


def bank():
    """Every noise file, 16 kHz mono, by kind."""
    global _bank
    if _bank is None:
        _bank = {"vacuum": [], "dryer": [], "babble": []}
        for f in held_in():
            x, sr = sf.read(f, dtype="float32", always_2d=True)
            x = signal.resample_poly(x.mean(1), SR, sr).astype(np.float32)
            x = x[int(0.5 * SR):-int(0.5 * SR)][: 90 * SR]  # fades off; at most 90 s each
            if len(x) > SR * 3:
                _bank[os.path.basename(f).split("-")[0]].append((x / (np.std(x) + 1e-9)).astype(np.float16))
    return _bank


def noise_files(held_out=False):
    """One file in five is kept out of training, to test with noise the model never heard."""
    files = sorted(glob.glob("/w/noise/*.mp3"))
    return [f for i, f in enumerate(files) if (i % 5 == 0) == held_out]


def held_in():
    return noise_files(False)


def real_noise(n, rng, kind=None):
    b = bank()
    kind = kind or rng.choice(["vacuum", "dryer", "babble", "babble"])
    out = np.zeros(n, np.float32)
    for _ in range(1 if kind != "babble" else rng.integers(1, 3)):
        x = b[kind][rng.integers(len(b[kind]))]
        if len(x) < n:
            x = np.tile(x, n // len(x) + 1)
        s = rng.integers(0, len(x) - n + 1)
        out += x[s:s + n].astype(np.float32) * rng.uniform(0.5, 1)
    if rng.random() < 0.3 and kind != "babble":  # a machine and people at once
        out += real_noise(n, rng, "babble") * rng.uniform(0.2, 0.8)
    return out / (np.std(out) + 1e-9)


def far(x, rng):
    """Said from 1-2 m: more room, less direct sound."""
    rt60 = rng.uniform(0.3, 1.0)
    m = int(SR * rt60)
    ir = rng.standard_normal(m) * np.exp(-6.9 * np.arange(m) / m)
    ir[0] = rng.uniform(1, 6)
    wet = signal.fftconvolve(x, ir)[: len(x)]
    return (wet / (np.max(np.abs(wet)) + 1e-9) * np.max(np.abs(x))).astype(np.float32)


def place(x, rng, total=feats.CLIP, tail=(0.0, 0.25), hard=True):
    """Like augment.salon, with real noise most of the time and harder mixes."""
    if rng.random() < 0.5:
        x = augment.speed(x, rng.uniform(0.9, 1.1))
    if rng.random() < 0.45:
        x = far(x, rng)
    elif rng.random() < 0.4:
        x = augment.room(x, rng)
    x = augment.microphone(x, rng) if rng.random() < 0.7 else x
    after = int(SR * rng.uniform(*tail))
    x = x[-(total - after):]
    out = np.zeros(total, np.float32)
    out[total - after - len(x): total - after] = x
    out *= 10 ** (rng.uniform(-36, -4) / 20) / (np.max(np.abs(out)) + 1e-9)
    noise = real_noise(total, rng) if rng.random() < 0.75 else augment.background(total, rng, [])
    snr = rng.uniform(-3, 15) if hard else rng.uniform(5, 25)
    out = augment.mix(out, noise, snr) if rng.random() < 0.9 else out + noise * 10 ** (rng.uniform(-70, -50) / 20)
    if rng.random() < 0.08:
        out = np.clip(out * rng.uniform(3, 10), -1, 1)
    return np.clip(out, -1, 1).astype(np.float32)


def job(args):
    name, kind, count, seed = args
    rng = random.Random(seed)
    nrng = np.random.default_rng(seed)
    nspk = speakers(name) if name else 1
    english = name == ENGLISH
    out = []
    for _ in range(count):
        spk = rng.randrange(nspk) if nspk > 1 else None
        if kind == "pos":
            x = synth(name, rng.choice(texts.WAKE_PHONEMES if english else texts.WAKE_TEXT), rng, spk, english)
            clip = place(x, nrng)
        elif kind == "near":
            x = synth(name, rng.choice(texts.NEAR_PHONEMES if english else texts.NEAR_TEXT), rng, spk, english)
            clip = place(x, nrng, tail=(0.0, 0.6))
        elif kind == "talk":
            x = synth(name, texts.long_talk(rng, 2) if not english else " ".join(rng.sample(texts.EN_SENTENCES, 2)), rng, spk)
            cut = rng.randrange(max(1, len(x) - feats.CLIP // 2))
            clip = place(x[: cut + feats.CLIP], nrng, tail=(0.0, 0.8))
        else:  # real noise alone, any loudness
            clip = np.clip(real_noise(feats.CLIP, nrng) * 10 ** (nrng.uniform(-50, -8) / 20), -1, 1).astype(np.float32)
        out.append(feats.clip_features(clip))
    return kind, np.array(out)


def load(path):
    x, sr = sf.read(path, dtype="float32", always_2d=True)
    return signal.resample_poly(x.mean(1), SR, sr).astype(np.float32) if sr != SR else x.mean(1)


def real_jobs(args):
    """The user's own clips 01-16: the phrase (oida) and what set it off by itself (sola)."""
    path, kind, copies, seed = args
    import onnxruntime as ort
    model = ort.InferenceSession(os.environ.get("PEAK_MODEL", "/w/data/oye_kira_v1.onnx"), providers=["CPUExecutionProvider"])
    nrng = np.random.default_rng(seed)
    x = load(path)
    e = feats.embeddings(np.concatenate([np.zeros(SR, np.float32), x])).astype(np.float32)
    win = np.stack([e[i - 16:i] for i in range(16, len(e) + 1)])
    s = model.run(None, {"features": win})[0].ravel()
    peak = int(np.argmax(s))
    end = 1280 * peak + 15360  # sample in x where that window ends (1 s of padding taken off)
    end = min(len(x), max(feats.CLIP // 2, end))
    seg = x[max(0, end - int(1.6 * SR)):end]
    pos, neg = [], []
    if kind == "oida":
        for _ in range(copies):
            pos.append(feats.clip_features(place(seg, nrng, tail=(0.0, 0.2))))
        # what came well before the phrase: the user's ordinary talk and the room
        for i in range(max(0, peak - 60), max(0, peak - 15)):
            if s[i] < 0.3:
                neg.append(win[i].astype(np.float16))
    else:
        for _ in range(copies):
            neg.append(feats.clip_features(place(seg, nrng, tail=(0.0, 0.3), hard=False)))
        neg += [w.astype(np.float16) for w in win[max(0, peak - 3):peak + 4]]
    return np.array(pos).reshape(-1, 16, 96), np.array(neg).reshape(-1, 16, 96)


def main():
    n = lambda base: max(2, int(base * SCALE))
    jobs, seed = [], 5000
    for name in SPANISH:
        for kind, per in (("pos", 400), ("near", 300), ("talk", 400)):
            for _ in range(4):
                jobs.append((name, kind, n(per // 4), seed)); seed += 1
    for kind, per in (("pos", 2400), ("near", 1200), ("talk", 800)):
        for _ in range(16):
            jobs.append((ENGLISH, kind, n(per // 16), seed)); seed += 1
    for _ in range(12):
        jobs.append((None, "noise", n(400), seed)); seed += 1
    random.Random(1).shuffle(jobs)

    rjobs = []
    for f in sorted(glob.glob("/w/eval/real2/*.wav")):
        b = os.path.basename(f)
        if b[:2] in TRAIN_CLIPS and "-no-oida-" not in b:
            kind = "sola" if "-sola-" in b else "oida"
            rjobs.append((f, kind, n(60) if kind == "oida" else n(120), seed)); seed += 1

    got = {"pos": [], "near": [], "talk": [], "noise": []}
    with Pool(7) as pool:
        rp, rn = [], []
        for p, q in pool.imap_unordered(real_jobs, rjobs):
            rp.append(p); rn.append(q)
        print("real", sum(len(a) for a in rp), "pos", sum(len(a) for a in rn), "neg", flush=True)
        for i, (kind, x) in enumerate(pool.imap_unordered(job, jobs)):
            got[kind].append(x)
            print(f"{i + 1}/{len(jobs)} {kind} {len(x)}", flush=True)
    np.save(OUT + "/pos_real.npy", np.concatenate(rp))
    np.save(OUT + "/hard_neg.npy", np.concatenate(rn))
    np.save(OUT + "/pos4.npy", np.concatenate(got["pos"]))
    np.save(OUT + "/neg4.npy", np.concatenate(got["near"] + got["talk"] + got["noise"]))
    np.save(OUT + "/neg4_near.npy", np.concatenate(got["near"]))
    print({k: sum(len(a) for a in v) for k, v in got.items()}, flush=True)


if __name__ == "__main__":
    main()
