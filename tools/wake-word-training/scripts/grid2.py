"""Rules side by side on whole real tests no model trained on (eval/real4 computer, eval/real5 phone)."""
import glob, os, sys
import numpy as np
import onnxruntime as ort
sys.path.insert(0, "/w/scripts")
import eval3
RULES = [(0.8, 2), (0.9, 2), (0.8, 3), (0.9, 3), (0.95, 3), (0.9, 4), (0.95, 4)]
def fires(s, th, run):
    return any(s[i:i + run].min() >= th for i in range(len(s) - run + 1))
for name in sys.argv[1:]:
    m = ort.InferenceSession(f"/w/data/oye_kira_{name}.onnx", providers=["CPUExecutionProvider"])
    for d in ("real4", "real5"):
        fs = [f for f in sorted(glob.glob(f"/w/eval/{d}/*.wav")) if not os.environ.get("ODD") or int(os.path.basename(f)[:2]) % 2 == 1]
        sc = {f: [m.run(None, {"features": eval3.windows(f, o)})[0].ravel() for o in (0, 3, 6)] for f in fs}
        for th, run in RULES:
            ok = sum(np.mean([fires(s, th, run) for s in sc[f]]) for f in fs if "-sola-" not in f)
            bad = sum(np.mean([fires(s, th, run) for s in sc[f]]) for f in fs if "-sola-" in f)
            print(f"{name} {d} th {th} x{run}: frase {ok:.1f}/{sum('-sola-' not in f for f in fs)}, sola {bad:.1f}/{sum('-sola-' in f for f in fs)}", flush=True)
