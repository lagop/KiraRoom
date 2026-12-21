"""A clean recording made to sound like a salon: another microphone, a room, a dryer, people talking."""
import numpy as np
from scipy import signal

SR = 16000


def colored_noise(n: int, rng: np.random.Generator, slope: float) -> np.ndarray:
    """slope 0 white, 1 pink, 2 brown."""
    spec = rng.standard_normal(n // 2 + 1) + 1j * rng.standard_normal(n // 2 + 1)
    f = np.arange(len(spec), dtype=np.float64)
    f[0] = 1
    x = np.fft.irfft(spec / f ** (slope / 2), n)
    return (x / (np.std(x) + 1e-9)).astype(np.float32)


def dryer(n: int, rng: np.random.Generator) -> np.ndarray:
    """A hairdryer: broadband airflow plus a motor hum and its harmonics."""
    air = colored_noise(n, rng, rng.uniform(0.5, 1.5))
    b, a = signal.butter(2, [rng.uniform(300, 900), rng.uniform(3500, 7000)], btype="band", fs=SR)
    air = signal.lfilter(b, a, air)
    t = np.arange(n) / SR
    f0 = rng.uniform(90, 220)
    hum = sum(rng.uniform(0.1, 0.5) / k * np.sin(2 * np.pi * f0 * k * t + rng.uniform(0, 6)) for k in range(1, 6))
    x = air / (np.std(air) + 1e-9) + hum
    return (x / (np.std(x) + 1e-9)).astype(np.float32)


def music(n: int, rng: np.random.Generator) -> np.ndarray:
    """Something like background music: notes with harmonics, a beat."""
    t = np.arange(n) / SR
    x = np.zeros(n, np.float32)
    step = int(SR * rng.uniform(0.2, 0.5))
    for start in range(0, n, step):
        f = 110 * 2 ** (rng.integers(0, 36) / 12)
        seg = slice(start, min(n, start + step * 2))
        env = np.exp(-np.arange(seg.stop - seg.start) / (SR * rng.uniform(0.1, 0.6)))
        x[seg] += env * sum(np.sin(2 * np.pi * f * k * t[seg]) / k for k in range(1, 4))
    if rng.random() < 0.5:
        beat = colored_noise(n, rng, 0) * (np.sin(2 * np.pi * rng.uniform(1.5, 2.5) * t) > 0.95)
        x += 0.5 * beat
    return (x / (np.std(x) + 1e-9)).astype(np.float32)


def room(x: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    rt60 = rng.uniform(0.15, 0.8)
    n = int(SR * rt60)
    ir = rng.standard_normal(n) * np.exp(-6.9 * np.arange(n) / n)
    ir[0] = 1 / rng.uniform(0.05, 0.4)
    wet = signal.fftconvolve(x, ir)[: len(x)]
    return (wet / (np.max(np.abs(wet)) + 1e-9) * np.max(np.abs(x))).astype(np.float32)


def microphone(x: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Another microphone: cut lows and highs, a bump somewhere."""
    b, a = signal.butter(2, rng.uniform(60, 350), btype="high", fs=SR)
    x = signal.lfilter(b, a, x)
    b, a = signal.butter(2, rng.uniform(3000, 7600), btype="low", fs=SR)
    x = signal.lfilter(b, a, x)
    if rng.random() < 0.5:
        f0, q, gain = rng.uniform(300, 4000), rng.uniform(0.7, 3), rng.uniform(-8, 8)
        b, a = signal.iirpeak(f0, q, fs=SR)
        x = x + (10 ** (gain / 20) - 1) * signal.lfilter(b, a, x)
    return x.astype(np.float32)


def speed(x: np.ndarray, factor: float) -> np.ndarray:
    n = max(1, int(len(x) / factor))
    return signal.resample(x, n).astype(np.float32)


def mix(clean: np.ndarray, noise: np.ndarray, snr_db: float) -> np.ndarray:
    p_clean = np.mean(clean ** 2) + 1e-12
    p_noise = np.mean(noise ** 2) + 1e-12
    return clean + noise * np.sqrt(p_clean / p_noise / 10 ** (snr_db / 10))


def background(n: int, rng: np.random.Generator, talk: list) -> np.ndarray:
    kind = rng.choice(["white", "pink", "brown", "dryer", "dryer", "music", "babble", "babble"])
    if kind == "dryer":
        return dryer(n, rng)
    if kind == "music":
        return music(n, rng)
    if kind == "babble" and talk:
        x = np.zeros(n, np.float32)
        for _ in range(rng.integers(1, 5)):
            t = talk[rng.integers(len(talk))]
            if len(t) < n:
                t = np.tile(t, n // len(t) + 1)
            start = rng.integers(0, len(t) - n + 1)
            x += t[start:start + n] * rng.uniform(0.3, 1)
        return x / (np.std(x) + 1e-9)
    return colored_noise(n, rng, {"white": 0, "pink": 1, "brown": 2}.get(kind, 1))


def salon(x: np.ndarray, rng: np.random.Generator, talk: list, total: int, tail: tuple = (0.0, 0.25)) -> np.ndarray:
    """Places x at the end of `total` samples (a little silence after) and makes it sound real."""
    x = speed(x, rng.uniform(0.88, 1.12)) if rng.random() < 0.6 else x
    if rng.random() < 0.5:
        x = room(x, rng)
    x = microphone(x, rng) if rng.random() < 0.8 else x
    after = int(SR * rng.uniform(*tail))
    x = x[-(total - after):]
    out = np.zeros(total, np.float32)
    out[total - after - len(x): total - after] = x
    level = 10 ** (rng.uniform(-32, -6) / 20)
    out *= level / (np.max(np.abs(out)) + 1e-9)
    floor = background(total, rng, talk)
    if rng.random() < 0.85:
        out = mix(out, floor, rng.uniform(-2, 25))
    else:
        out = out + floor * 10 ** (rng.uniform(-75, -55) / 20)
    if rng.random() < 0.08:  # too close to the microphone, like the first real take
        out = np.clip(out * rng.uniform(3, 12), -1, 1)
    return np.clip(out, -1, 1).astype(np.float32)
