"""Check a disposable TensorFlow CPU serving graph against eager probabilities."""

from __future__ import annotations

from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TYPE_CHECKING

import numpy as np

from signlab_worker.desktop_preprocessing import FloatArray

from .inputs import LABELS

if TYPE_CHECKING:
    import keras

EXPORT_ATOL = 1e-5


def _compare(expected: FloatArray, actual: FloatArray, count: int) -> float:
    for scores in (expected, actual):
        if (
            scores.dtype != np.float32
            or scores.shape != (count, len(LABELS))
            or not np.isfinite(scores).all()
            or np.any((scores < 0) | (scores > 1))
            or not np.allclose(scores.sum(axis=1), 1, atol=EXPORT_ATOL, rtol=0)
        ):
            raise ValueError("Invalid serving probabilities")
    error = float(np.max(np.abs(expected - actual)))
    if error > EXPORT_ATOL or not np.array_equal(expected.argmax(axis=1), actual.argmax(axis=1)):
        raise ValueError("SavedModel probability or first-maximum mismatch")
    return error


def verify_export(model: keras.Model, examples: FloatArray, directory: Path) -> float:
    """Score one synthetic batch, then discard the export even if parity fails."""
    if (
        examples.dtype != np.float32
        or examples.shape[1:] != (30, 126)
        or not 1 <= len(examples) <= 32
        or not np.isfinite(examples).all()
    ):
        raise ValueError("Expected 1 to 32 finite desktop examples")

    import tensorflow as tf

    def serve(features: tf.Tensor) -> dict[str, tf.Tensor]:
        return {"probabilities": model(features, training=False)}

    with tf.device("/CPU:0"), TemporaryDirectory(dir=directory) as path:
        batch = tf.convert_to_tensor(examples)
        expected = model(batch, training=False).numpy()
        # Track only the variables captured by the inference graph. Reload needs neither
        # the optimizer nor a Python registry of custom Keras layers.
        module = tf.Module()
        module.weights = list(model.variables)
        spec = tf.TensorSpec((None, 30, 126), tf.float32, name="input")
        signature = tf.function(serve, input_signature=[spec], autograph=False)
        tf.saved_model.save(module, path, signatures={"serving_default": signature})
        restored = tf.saved_model.load(path)
        predict = restored.signatures["serving_default"]
        actual = predict(input=batch)["probabilities"].numpy()
        return _compare(expected, actual, len(examples))
