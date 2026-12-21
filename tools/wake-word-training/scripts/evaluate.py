"""Scores the model on recordings it never saw: the real takes, and the Windows voices.

python evaluate.py [threshold]
Each file is run as a stream: 1 s of silence, the file, 0.5 s of silence; the score is the highest along the way.
"""
import glob
import os
import sys

import numpy as np
import onnxruntime as ort
import soundfile as sf
from scipy import signal

sys.path.insert(0, "/w/scripts")
import feats

TH = float(sys.argv[1]) if len(sys.argv) > 1 else 0.5
# How many steps in a row must reach the threshold.
RUN = int(sys.argv[2]) if len(sys.argv) > 2 else 1


# Or one step at least this high (HI=0.95), on top of RUN in a row.
HI = float(os.environ.get("HI", "2"))


def reached(s):
    """The highest score held for RUN steps in a row (or reached once above HI)."""
    if RUN == 1:
        return s
    r = np.array([s[i:i + RUN].min() for i in range(max(1, len(s) - RUN + 1))])
    return np.maximum(r, np.where(s[:len(r)] >= HI, 1.0, 0.0))
MODEL = ort.InferenceSession(os.environ.get("MODEL", "/w/data/oye_kira.onnx"), providers=["CPUExecutionProvider"])


def load(path):
    x, sr = sf.read(path, dtype="float32", always_2d=True)
    x = x.mean(axis=1)
    if sr != 16000:
        x = signal.resample_poly(x, 16000, sr).astype(np.float32)
    return x


def scores(x):
    x = np.concatenate([np.zeros(16000, np.float32), x, np.zeros(8000, np.float32)])
    e = feats.embeddings(x).astype(np.float32)
    if len(e) < 16:
        return np.zeros(1)
    win = np.stack([e[i:i + 16] for i in range(len(e) - 15)])
    return MODEL.run(None, {"features": win})[0].ravel()


def group(pattern, want):
    files = sorted(glob.glob(pattern))
    best = [float(reached(scores(load(f))).max()) for f in files]
    ok = [(b > TH) == want for b in best]
    return files, best, ok


def report(name, pattern, want):
    files, best, ok = group(pattern, want)
    if not files:
        return
    print(f"{name}: {sum(ok)}/{len(files)} {'reconocidas' if want else 'sin aviso'}  (puntuación media {np.mean(best):.2f})")
    bad = [(os.path.basename(f), round(b, 2)) for f, b, o in zip(files, best, ok) if not o]
    if bad:
        print("   fallos:", bad[:12])


report("Reales (zip, tu voz)", "/w/eval/real/*.wav", True)
report("Windows: Oye Kira", "/w/eval/tts/*-wake-*.wav", True)
report("Windows: Oye Kira + orden", "/w/eval/tts/*-wakecmd-*.wav", True)
report("Windows: media frase", "/w/eval/tts/*-h[0-9]*.wav", False)
report("Windows: otras frases", "/w/eval/tts/*-n[0-9]*.wav", False)

# Talk without the phrase, file by file: false alarms (a hit, then 2 s of quiet) per minute of audio.
talk = sorted(glob.glob("/w/eval/tts/*-n[0-9]*.wav")) + sorted(glob.glob("/w/eval/tts/*-h[0-9]*.wav"))
alarms, seconds = 0, 0.0
for f in talk:
    x = load(f)
    seconds += len(x) / 16000
    last = -100
    for i, v in enumerate(reached(scores(x))):
        if v > TH and i - last > 25:
            alarms += 1
            last = i
print(f"Conversación sin la frase ({seconds / 60:.1f} min): {alarms} falsos avisos")


# The noisy real test, clips 17-30 (never trained on): every one but the 'sola' ones holds the phrase.
late = [f for f in sorted(glob.glob("/w/eval/real2/*.wav")) if int(os.path.basename(f)[:2]) >= 17]
for name, want, fs_ in (("Prueba con ruido 17-30: con la frase", True, [f for f in late if "-sola-" not in f]),
                        ("Prueba con ruido 17-30: saltó sola", False, [f for f in late if "-sola-" in f])):
    best = [float(reached(scores(load(f))).max()) for f in fs_]
    ok = [(b > TH) == want for b in best]
    print(f"{name}: {sum(ok)}/{len(fs_)}", [(os.path.basename(f)[:9], round(b, 2)) for f, b, o in zip(fs_, best, ok) if not o])

# Windows voices over real noise the model never heard (one noise file in five), at 5 dB.
sys.argv = sys.argv[:1]
import gen4
rng = np.random.default_rng(7)
bank = {}
for f in gen4.noise_files(held_out=True):
    x = load(f)
    bank.setdefault(os.path.basename(f).split("-")[0], []).append(x / (np.std(x) + 1e-9))
def noisy(x, snr):
    kind = rng.choice(list(bank))
    nz = bank[kind][rng.integers(len(bank[kind]))]
    nz = np.tile(nz, len(x) // len(nz) + 2)
    s = rng.integers(0, len(nz) - len(x))
    return np.clip(gen4.augment.mix(x, nz[s:s + len(x)], snr), -1, 1).astype(np.float32)
for snr in (10, 3):
    wake = sorted(glob.glob("/w/eval/tts/*-wake-*.wav")) + sorted(glob.glob("/w/eval/real/*.wav"))
    hit = [float(reached(scores(noisy(load(f), snr))).max()) > TH for f in wake]
    alarms, seconds = 0, 0.0
    for f in talk:
        x = noisy(load(f), snr)
        seconds += len(x) / 16000
        last = -100
        for i, v in enumerate(reached(scores(x))):
            if v > TH and i - last > 25:
                alarms += 1
                last = i
    real_hits = sum(hit[-15:])
    print(f"Ruido real a {snr} dB: tu voz (20 dic) {real_hits}/15, Windows {sum(hit[:-15])}/{len(hit) - 15}, falsos avisos {alarms} en {seconds / 60:.1f} min")
