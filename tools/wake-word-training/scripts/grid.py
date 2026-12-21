"""Hearing vs false hits for several rules, on the unseen real clips (prueba 2 17-30 + prueba 3 odd) and the Windows set."""
import glob, os, sys
import numpy as np
import onnxruntime as ort
sys.path.insert(0, "/w/scripts")
import eval3
held = [f for f in eval3.files if any(k(f) for k in eval3.SETS.values())]
tts_wake = sorted(glob.glob("/w/eval/tts/*-wake-*.wav"))[::3]
tts_not = sorted(glob.glob("/w/eval/tts/*-n[0-9]*.wav")) + sorted(glob.glob("/w/eval/tts/*-h[0-9]*.wav"))
RULES = [(0.8, 2, 0.95), (0.8, 2, 2), (0.9, 2, 0.97), (0.9, 2, 2), (0.9, 3, 2), (0.95, 2, 2), (0.8, 3, 0.98)]
def fires(s, th, run, sure):
    return any(s[i:i + run].min() >= th for i in range(len(s) - run + 1)) or s.max() >= sure
def tts_scores(m, f):
    x = eval3.probe3.load(f)
    x = np.concatenate([np.zeros(16000, np.float32), x, np.zeros(8000, np.float32)])
    e = eval3.feats.embeddings(x)
    w = np.stack([e[i - 16:i] for i in range(16, len(e) + 1)]).astype(np.float32)
    return m.run(None, {"features": w})[0].ravel()
for name in sys.argv[1:]:
    m = ort.InferenceSession(f"/w/data/oye_kira_{name}.onnx", providers=["CPUExecutionProvider"])
    real = {f: [m.run(None, {"features": eval3.windows(f, o)})[0].ravel() for o in (0, 3, 6)] for f in held}
    tw = [tts_scores(m, f) for f in tts_wake]
    tn = [tts_scores(m, f) for f in tts_not]
    for th, run, sure in RULES:
        o = sum(np.mean([fires(s, th, run, sure) for s in v]) for f, v in real.items() if "-sola-" not in f and "-no-oida-" not in f)
        n_o = sum(1 for f in real if "-sola-" not in f and "-no-oida-" not in f)
        so = sum(np.mean([fires(s, th, run, sure) for s in v]) for f, v in real.items() if "-sola-" in f)
        n_s = sum(1 for f in real if "-sola-" in f)
        print(f"{name} th {th} x{run} sure {sure}: tu voz {o:.1f}/{n_o}, sola {so:.1f}/{n_s}, "
              f"Windows frase {sum(fires(s, th, run, sure) for s in tw)}/{len(tw)}, Windows otras {sum(fires(s, th, run, sure) for s in tn)}/{len(tn)}", flush=True)
