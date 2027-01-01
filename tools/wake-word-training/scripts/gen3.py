"""More of what is NOT «Oye Kira»: long talk, every moment of it.

Each synthesis is made to sound like a salon as a whole, and then every window of 16 embeddings
(one every 160 ms) becomes a negative example. Spanish talk is said by the Spanish voices and,
through Spanish phonemes, by the 900 voices of the English model.

python gen2.py <syntheses per job>   -> data/neg2.npy
"""
import random
import sys
import warnings
from multiprocessing import Pool

warnings.filterwarnings("ignore")
import numpy as np

sys.path.insert(0, "/w/scripts")
import augment
import feats
import texts
from gen import ENGLISH, SPANISH, speakers, synth, voice

PER_JOB = int(sys.argv[1]) if len(sys.argv) > 1 else 12
STEP = 2  # embeddings: 2 x 80 ms


def near_chain(rng):
    """A few near phrases in a row, never «Oye.» right before «Kira…» (that would be the phrase)."""
    out = []
    while len(out) < 5:
        p = rng.choice(texts.NEAR_TEXT)
        if out and out[-1] in ("Oye.", "Oye, ¿y Kira?") and p.startswith("Kira"):
            continue
        out.append(p)
    return " ".join(out)


_es = None


def spanish_phonemes(text):
    """With its own Spanish voice, so the English one stays loaded."""
    global _es
    if _es is None:
        from piper_tts import PiperVoice
        _es = PiperVoice.load(f"/w/voices/{SPANISH[2]}.onnx")
    return " ".join("".join(s) for s in _es.phonemize(text))


def salon_long(x, rng, talk):
    if rng.random() < 0.5:
        x = augment.room(x, rng)
    if rng.random() < 0.8:
        x = augment.microphone(x, rng)
    x = x * 10 ** (rng.uniform(-32, -6) / 20) / (np.max(np.abs(x)) + 1e-9)
    floor = augment.background(len(x), rng, talk)
    if rng.random() < 0.8:
        x = augment.mix(x, floor, rng.uniform(0, 25))
    else:
        x = x + floor * 10 ** (rng.uniform(-75, -55) / 20)
    return np.clip(x, -1, 1).astype(np.float32)


def windows(x):
    x = np.concatenate([np.zeros(8000, np.float32), x, np.zeros(8000, np.float32)])
    e = feats.embeddings(x)
    return [e[i:i + 16] for i in range(0, len(e) - 15, STEP)]


def job(args):
    name, seed = args
    rng = random.Random(seed)
    nrng = np.random.default_rng(seed)
    english = name == ENGLISH
    nspk = speakers(name)
    out = []
    talk = []
    for k in range(PER_JOB):
        text = near_chain(rng) if k % 3 == 0 else texts.made_up(rng, rng.randint(6, 10)) if k % 3 == 1 else " ".join(texts.built_sentence(rng) for _ in range(3))
        spk = rng.randrange(nspk) if nspk > 1 else None
        if english:
            ph = spanish_phonemes(text)
            x = synth(ENGLISH, ph, rng, spk, phonemes=True)
        else:
            x = synth(name, text, rng, spk)
        talk.append(x)
        out.extend(windows(salon_long(x, nrng, talk[-3:])))
    return np.array(out, dtype=np.float16)


def saved_job(args):
    x = job(args)
    np.save(f"/w/data/neg3/{args[1]}.npy", x)
    return args[1], x


def main():
    jobs = [(name, 5000 + i * 10 + j) for i, name in enumerate(SPANISH) for j in range(4)]
    jobs += [(ENGLISH, 6000 + j) for j in range(24)]
    random.Random(1).shuffle(jobs)
    import os
    os.makedirs("/w/data/neg3", exist_ok=True)
    todo = [j for j in jobs if not os.path.exists(f"/w/data/neg3/{j[1]}.npy")]
    with Pool(7) as pool:
        for i, (seed, x) in enumerate(pool.imap_unordered(saved_job, todo)):
            print(f"{i + 1}/{len(todo)} {len(x)}", flush=True)
    neg = np.concatenate([np.load(f"/w/data/neg3/{j[1]}.npy") for j in jobs])
    np.save("/w/data/neg3.npy", neg)
    print("neg2", neg.shape)


if __name__ == "__main__":
    main()
