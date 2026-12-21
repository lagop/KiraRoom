"""The openWakeWord front end (Apache 2.0 models): 16 kHz audio -> 96-number embeddings every 80 ms.

Same steps as openwakeword.utils.AudioFeatures, without the package's other dependencies:
melspectrogram.onnx on int16-scale floats, then x/10 + 2, then embedding_model.onnx over
windows of 76 frames every 8 frames.
"""
import numpy as np
import onnxruntime as ort

_opts = ort.SessionOptions()
_opts.intra_op_num_threads = 1
_opts.inter_op_num_threads = 1
MEL = ort.InferenceSession("/w/base/melspectrogram.onnx", _opts, providers=["CPUExecutionProvider"])
EMB = ort.InferenceSession("/w/base/embedding_model.onnx", _opts, providers=["CPUExecutionProvider"])
MEL_IN = MEL.get_inputs()[0].name
EMB_IN = EMB.get_inputs()[0].name

SR = 16000
CLIP = 33600  # 2.1 s: enough for 16 embeddings
N_EMB = 16


def melspec(x: np.ndarray) -> np.ndarray:
    """x: float audio in [-1, 1]. Returns (frames, 32)."""
    pcm = np.clip(x * 32767, -32768, 32767).astype(np.int16).astype(np.float32)
    out = MEL.run(None, {MEL_IN: pcm[None, :]})[0]
    return np.squeeze(out) / 10 + 2


def embeddings(x: np.ndarray) -> np.ndarray:
    spec = melspec(x)
    windows = [spec[i:i + 76] for i in range(0, spec.shape[0], 8) if spec[i:i + 76].shape[0] == 76]
    batch = np.array(windows, dtype=np.float32)[..., None]
    return EMB.run(None, {EMB_IN: batch})[0].reshape(len(windows), 96)


def clip_features(x: np.ndarray) -> np.ndarray:
    """The last 16 embeddings of a 2.1 s clip: what the classifier sees when the clip ends."""
    if len(x) < CLIP:
        x = np.concatenate([np.zeros(CLIP - len(x), np.float32), x])
    e = embeddings(x[-CLIP:])
    return e[-N_EMB:].astype(np.float16)
