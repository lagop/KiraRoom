"""How much louder the phrase is than what came before it, for each real clip.

Phrase: the loudest 20 ms frames (90th percentile) of the 1,28 s the model looked at when it peaked.
Background: the quiet frames (20th percentile) of the up to 5 s before that.
"""
import glob, os, sys
import numpy as np
import onnxruntime as ort
sys.path.insert(0, "/w/scripts")
import feats, probe3
m = ort.InferenceSession("/w/data/oye_kira_v2.onnx", providers=["CPUExecutionProvider"])
F = 320
def db(v): return 20 * np.log10(v + 1e-9)
for f in sorted(glob.glob("/w/eval/real2/*.wav")) + sorted(glob.glob("/w/eval/real3/*.wav")):
    b = os.path.basename(f)
    if "-no-oida-" in b: continue
    x = probe3.load(f)
    e = feats.embeddings(np.concatenate([np.zeros(16000, np.float32), x]))
    w = np.stack([e[i - 16:i] for i in range(16, len(e) + 1)]).astype(np.float32)
    s = m.run(None, {"features": w})[0].ravel()
    late = np.where(s >= 0.5)[0]
    j = late[-1] if len(late) else int(np.argmax(s))
    end = min(len(x), 1280 * j + 15360)
    start = max(0, end - 20480)
    fr = lambda a: np.array([np.sqrt(np.mean(a[i:i + F] ** 2)) for i in range(0, len(a) - F, F)])
    ph = db(np.percentile(fr(x[start:end]), 90))
    before = x[max(0, start - int(os.environ.get("BEFORE", "64000"))):start]
    bg = db(np.percentile(fr(before), 20)) if len(before) > 8000 else float("nan")
    bgl = db(np.percentile(fr(before), 80)) if len(before) > 8000 else float("nan")
    kind = "SOLA" if "-sola-" in b else "oida"
    print(f"{os.path.basename(os.path.dirname(f))}/{b[:2]} {kind} phrase {ph:6.1f} bg20 {bg:6.1f} bg80 {bgl:6.1f} margin {ph - bg:5.1f} vs-loud {ph - bgl:5.1f}")
