"""Round 3: the second real test (eval/real3), even-numbered clips only; odd ones stay for testing.
What went off by itself there (the user saying «Oye», «Mira», «Hola, Kira»...) teaches what is not the phrase.

PEAK_MODEL=/w/data/oye_kira_v2.onnx python gen5.py   -> data/pos_real3.npy, data/hard_neg3.npy
"""
import glob
import os
import sys
from multiprocessing import Pool

import numpy as np

sys.path.insert(0, "/w/scripts")
import gen4


def main():
    jobs, seed = [], 9000
    for f in sorted(glob.glob("/w/eval/real3/*.wav")):
        b = os.path.basename(f)
        if int(b[:2]) % 2 == 1 or "-no-oida-" in b:
            continue
        kind = "sola" if "-sola-" in b else "oida"
        jobs.append((f, kind, 60 if kind == "oida" else 200, seed)); seed += 1
    with Pool(7) as pool:
        got = pool.map(gen4.real_jobs, jobs)
    pos = np.concatenate([p for p, _ in got])
    neg = np.concatenate([q for _, q in got])
    np.save("/w/data/pos_real3.npy", pos)
    np.save("/w/data/hard_neg3.npy", neg)
    print("pos", pos.shape, "neg", neg.shape, "from", len(jobs), "clips", flush=True)


if __name__ == "__main__":
    main()
