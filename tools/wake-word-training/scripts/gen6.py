"""Round 4: «Oye» + a name that ends like «Kira» («Oye, Pilar» set it off in a real test), over real noise,
and the two real tests of 21 December evening (eval/real4 computer, eval/real5 phone): even clips only.

PEAK_MODEL=/w/data/oye_kira_v3.onnx python gen6.py <scale>   -> data/neg6_names.npy, data/pos_real6.npy, data/hard_neg6.npy
"""
import glob
import os
import random
import sys
from multiprocessing import Pool

import numpy as np

sys.path.insert(0, "/w/scripts")
import feats
import gen4
from gen import ENGLISH, SPANISH, speakers, synth

SCALE = float(sys.argv[1]) if len(sys.argv) > 1 else 1.0
NAMES = ["Pilar", "Pili", "Mila", "Lila", "Lina", "Nila", "Tina", "Rita", "Gina", "Mira", "Ilda", "Hilda", "Kina",
         "Iris", "Isa", "Lidia", "Mía", "Lía", "Nina", "Vicky", "Silvia", "Elvira", "Irina", "Marina", "Clara",
         "Kika", "Lira", "Sira", "Vera", "Lara", "Sara", "Tere", "Piluca", "Mili", "Yolanda", "Rosa", "Inma"]
FORMS = ["Oye {n}.", "Oye, {n}.", "¡Oye, {n}!", "Oye, {n}, ¿me pasas eso?", "Oye {n}, ven un momento.", "{n}, oye.",
         "Oye, {n}, mira esto.", "Hola, {n}.", "Oye, oye, {n}."]
PHONEMES = ["ˈoʝe piˈlaɾ", "ˈoʝe ˈpili", "ˈoʝe ˈmila", "ˈoʝe ˈlila", "ˈoʝe ˈlina", "ˈoʝe ˈtina", "ˈoʝe ˈrita",
            "ˈoʝe ˈxina", "ˈoʝe ˈnina", "ˈoʝe ˈiɾis", "ˈoʝe ˈlidja", "ˈoʝe ˈmili", "ˈoʝe ˈkina", "ˈoʝe ˈbiki",
            "ˈoje piˈlaɾ", "ˈoʝe ˈpiluka", "ˈoʝe ˈmia"]


def job(args):
    name, count, seed = args
    rng = random.Random(seed)
    nrng = np.random.default_rng(seed)
    nspk = speakers(name)
    english = name == ENGLISH
    out = []
    for _ in range(count):
        spk = rng.randrange(nspk) if nspk > 1 else None
        if english:
            x = synth(name, rng.choice(PHONEMES), rng, spk, True)
        else:
            x = synth(name, rng.choice(FORMS).format(n=rng.choice(NAMES)), rng, spk)
        out.append(feats.clip_features(gen4.place(x, nrng, tail=(0.0, 0.6))))
    return np.array(out)


def main():
    n = lambda base: max(2, int(base * SCALE))
    jobs, seed = [], 20000
    for name in SPANISH:
        for _ in range(4):
            jobs.append((name, n(110), seed)); seed += 1
    for _ in range(16):
        jobs.append((ENGLISH, n(110), seed)); seed += 1
    rjobs = []
    for d in ("real4", "real5"):
        for f in sorted(glob.glob(f"/w/eval/{d}/*.wav")):
            b = os.path.basename(f)
            if int(b[:2]) % 2 == 1 or "-no-oida-" in b:
                continue
            kind = "sola" if "-sola-" in b else "oida"
            rjobs.append((f, kind, n(40) if kind == "oida" else n(200), seed)); seed += 1
    with Pool(7) as pool:
        got = pool.map(gen4.real_jobs, rjobs)
        names = [x for i, x in enumerate(pool.imap_unordered(job, jobs)) if print(f"{i + 1}/{len(jobs)}", flush=True) or True]
    np.save("/w/data/pos_real6.npy", np.concatenate([p for p, _ in got]))
    np.save("/w/data/hard_neg6.npy", np.concatenate([q for _, q in got]))
    np.save("/w/data/neg6_names.npy", np.concatenate(names))
    print("real", len(rjobs), "clips; names", sum(len(x) for x in names), flush=True)


if __name__ == "__main__":
    main()
