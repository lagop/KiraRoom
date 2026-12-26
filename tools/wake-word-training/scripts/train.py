"""Trains the «Oye Kira» classifier on the features from gen.py / gen2.py and exports it to ONNX.

python train.py [steps]
Each step sees 128 phrases and 384 things that are not the phrase, drawn at random.
"""
import sys

import numpy as np
import torch
from torch import nn

STEPS = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
torch.manual_seed(0)
torch.set_num_threads(6)
rng = np.random.default_rng(0)

parts = [("near", np.load("/w/data/neg.npy")[np.load("/w/data/neg_kind.npy") == 0]),
         ("short", np.load("/w/data/neg.npy")[np.load("/w/data/neg_kind.npy") != 0])]
import glob

long_parts = sorted(glob.glob("/w/data/neg2/*.npy"))
if long_parts:
    parts.append(("long", np.concatenate([np.load(f) for f in long_parts])))
varied_parts = sorted(glob.glob("/w/data/neg3/*.npy"))
if varied_parts:
    parts.append(("varied", np.concatenate([np.load(f) for f in varied_parts])))
for name, f in (("hard", "hard_neg"), ("noisy", "neg4"), ("near4", "neg4_near"), ("hard3", "hard_neg3"), ("hard6", "hard_neg6"), ("names", "neg6_names")):
    try:
        parts.append((name, np.load(f"/w/data/{f}.npy")))
    except FileNotFoundError:
        pass
# The phrase: synthetic (round 1), synthetic with real noise and distance (round 2), the user's own takes.
pos_parts = [("synth", np.load("/w/data/pos.npy"))]
for name, f in (("noisy", "pos4"), ("real", "pos_real"), ("real3", "pos_real3"), ("real6", "pos_real6")):
    try:
        pos_parts.append((name, np.load(f"/w/data/{f}.npy")))
    except FileNotFoundError:
        pass


def split(x):
    i = rng.permutation(len(x))
    k = max(1, len(x) // 20)
    return x[i[k:]], x[i[:k]]


pos_tr, pos_va = {}, {}
for name, x in pos_parts:
    pos_tr[name], pos_va[name] = split(x)
neg_tr, neg_va = {}, {}
for name, x in parts:
    neg_tr[name], neg_va[name] = split(x)
print("pos", {k: len(v) for k, v in pos_tr.items()}, {k: len(v) for k, v in neg_tr.items()}, flush=True)
# How often each kind is drawn: the near phrases are the hardest.
share = {"near": 0.13, "short": 0.04, "long": 0.13, "varied": 0.14, "hard": 0.06, "noisy": 0.1, "near4": 0.09, "hard3": 0.1, "hard6": 0.1, "names": 0.11}
pos_share = {"synth": 0.37, "noisy": 0.35, "real": 0.09, "real3": 0.09, "real6": 0.1}
pos_names = [n for n in pos_share if n in pos_tr]
pos_p = np.array([pos_share[n] for n in pos_names])
pos_p /= pos_p.sum()
names = [n for n in share if n in neg_tr]
p = np.array([share[n] for n in names])
p /= p.sum()


class Net(nn.Module):
    def __init__(self, dim=128):
        super().__init__()
        self.net = nn.Sequential(
            nn.Flatten(), nn.Linear(16 * 96, dim), nn.LayerNorm(dim), nn.ReLU(),
            nn.Dropout(0.3), nn.Linear(dim, dim), nn.LayerNorm(dim), nn.ReLU(),
            nn.Linear(dim, 1), nn.Sigmoid())

    def forward(self, x):
        return self.net(x)


def draw(x, n):
    return torch.tensor(x[rng.integers(0, len(x), n)].astype(np.float32))


def jitter(x):
    """Small changes so the model does not learn the synthetic voices by heart."""
    x = x + torch.randn_like(x) * 0.1 * x.std()
    shift = int(rng.integers(-1, 2))
    return torch.roll(x, shift, dims=1) if shift else x


model = Net()
opt = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-3)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=2e-3, total_steps=STEPS)
y = torch.cat([torch.ones(128, 1), torch.zeros(384, 1)])
w = torch.cat([torch.ones(128, 1), torch.full((384, 1), 2.0)])

for step in range(STEPS):
    model.train()
    counts = rng.multinomial(384, p)
    pc = rng.multinomial(128, pos_p)
    xb = torch.cat([draw(pos_tr[n], c) for n, c in zip(pos_names, pc)] + [draw(neg_tr[n], c) for n, c in zip(names, counts)])
    out = model(jitter(xb))
    loss = (nn.functional.binary_cross_entropy(out, y, reduction="none") * w).mean()
    opt.zero_grad()
    loss.backward()
    opt.step()
    sched.step()
    if (step + 1) % 1000 == 0:
        model.eval()
        with torch.no_grad():
            hit = {n: round((model(torch.tensor(v.astype(np.float32))) > 0.5).float().mean().item(), 3) for n, v in pos_va.items()}
            fa = {n: round((model(torch.tensor(v.astype(np.float32))) > 0.5).float().mean().item(), 4) for n, v in neg_va.items()}
        print(f"step {step + 1} loss {loss.item():.4f} hit {hit} false {fa}", flush=True)

model.eval()
torch.save(model.state_dict(), "/w/data/oye_kira.pt")
torch.onnx.export(model, torch.zeros(1, 16, 96), "/w/data/oye_kira.onnx", input_names=["features"],
                  output_names=["score"], dynamic_axes={"features": {0: "batch"}, "score": {0: "batch"}},
                  opset_version=13, dynamo=False)
print("saved /w/data/oye_kira.onnx", flush=True)
