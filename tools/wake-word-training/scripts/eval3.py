"""Each model on the real tests it never saw, with the browser's rule, averaged over 3 step alignments.

python eval3.py v1 v2 v3
"""
import glob
import os
import sys

import numpy as np
import onnxruntime as ort

sys.path.insert(0, "/w/scripts")
import feats
import probe3

SETS = {
    "prueba 2 (17-30)": lambda b: b.startswith("/w/eval/real2/") and int(os.path.basename(b)[:2]) >= 17,
    "prueba 3 (impares)": lambda b: b.startswith("/w/eval/real3/") and int(os.path.basename(b)[:2]) % 2 == 1,
}
files = sorted(glob.glob("/w/eval/real2/*.wav")) + sorted(glob.glob("/w/eval/real3/*.wav"))
feats_cache = {}


def windows(f, o):
    if (f, o) not in feats_cache:
        x = np.concatenate([np.zeros(160 * o, np.float32), probe3.load(f)])
        e = feats.embeddings(np.concatenate([np.zeros(16000, np.float32), x]))
        feats_cache[(f, o)] = np.stack([e[i - 16:i] for i in range(16, len(e) + 1)]).astype(np.float32)
    return feats_cache[(f, o)]


def fires(s):
    return any((s[i] >= 0.8 and s[i + 1] >= 0.8) or s[i] >= 0.95 for i in range(len(s) - 1))


for name in sys.argv[1:]:
    m = ort.InferenceSession(f"/w/data/oye_kira_{name}.onnx", providers=["CPUExecutionProvider"])
    out = []
    for label, keep in SETS.items():
        r = {"oida": [], "sola": [], "no": []}
        for f in filter(keep, files):
            k = "sola" if "-sola-" in f else "no" if "-no-oida-" in f else "oida"
            r[k].append(np.mean([fires(m.run(None, {"features": windows(f, o)})[0].ravel()) for o in (0, 3, 6)]))
        out.append(f"{label}: oída {sum(r['oida']):.1f}/{len(r['oida'])}, no oída antes {sum(r['no']):.1f}/{len(r['no'])}, "
                   f"salta sola {sum(r['sola']):.1f}/{len(r['sola'])}")
    print(name, " | ".join(out), flush=True)
