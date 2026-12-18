"""Fresh Dense + Attention fits on finite, preprocessed #76 tensors."""

from __future__ import annotations

import os
from pathlib import Path
from shutil import copyfileobj
from tempfile import TemporaryDirectory
from time import perf_counter_ns
from typing import TYPE_CHECKING, Any

import numpy as np

from signlab_worker.comparison.metrics import BASELINE, SEEDS
from signlab_worker.comparison.protocol import MAX_PARAMETERS, THREADS
from signlab_worker.training.inputs import LABELS, Examples
from signlab_worker.training.records import digest
from signlab_worker.training.runner import _configure_cpu

if TYPE_CHECKING:
    import keras

EPOCHS = 30


def _width(train: Examples, validation: Examples, scoring: Examples | None) -> int:
    """The caller checks split, plan, masks and feature order before densification."""
    width = train[0].shape[-1] if train[0].ndim == 3 else 0
    for pair in (train, validation, scoring):
        if pair is None:
            continue
        x, y = pair
        if (
            width < 126
            or 34_054 + 128 * (width - 126) > MAX_PARAMETERS
            or np.ma.isMaskedArray(x)
            or np.ma.isMaskedArray(y)
            or x.dtype != np.float32
            or y.dtype != np.int64
            or y.ndim != 1
            or x.shape != (len(y), 30, width)
            or not np.isfinite(x).all()
            or set(y.tolist()) != set(range(len(LABELS)))
        ):
            raise ValueError("Expected matched finite 30-row inputs and all five classes")
    return width


def _fresh_model(width: int, seed: int) -> keras.Model:
    import keras
    import tensorflow as tf

    from signlab_worker.training.registry import build, preset

    # One dedicated CPU worker may execute several cells sequentially.
    tf.config.threading.set_intra_op_parallelism_threads(THREADS)
    tf.config.threading.set_inter_op_parallelism_threads(1)
    tf.config.experimental.enable_op_determinism()
    keras.utils.clear_session()
    keras.utils.set_random_seed(seed)
    reference = build(preset(BASELINE))
    if width == 126:
        return reference
    # Keep the #99 graph, with only the first projection's fan-in changed. Reset
    # initializer RNGs after building the template. No learned weights are copied.
    keras.utils.set_random_seed(seed)
    inputs = keras.Input(shape=(30, width), dtype="float32", name="input")
    return keras.models.clone_model(reference, input_tensors=inputs)


def fit_cell(
    train: Examples,
    validation: Examples,
    *,
    seed: int,
    checkpoint: Path,
    scoring: Examples | None = None,
) -> dict[str, Any]:
    """Select on matched validation only, then predict the supplied eligible rows in order."""
    if type(seed) is not int or seed not in SEEDS:
        raise ValueError("Unexpected study seed")
    width = _width(train, validation, scoring)
    if checkpoint.suffix != ".keras" or checkpoint.exists() or checkpoint.is_symlink():
        raise ValueError("Expected a fresh .keras checkpoint")
    _configure_cpu(THREADS)
    with TemporaryDirectory(dir=checkpoint.parent) as staging:
        os.environ["KERAS_HOME"] = staging
        path = Path(staging) / "best.keras"
        result = _optimize(train, validation, width, seed, path, scoring)
        with path.open("rb") as source, checkpoint.open("xb") as output:
            copyfileobj(source, output)
        if digest(checkpoint) != result["sha256"]:
            raise ValueError("Checkpoint publication mismatch")
        return result


def _optimize(
    train: Examples,
    validation: Examples,
    width: int,
    seed: int,
    path: Path,
    scoring: Examples | None,
) -> dict[str, Any]:
    import keras

    from signlab_worker.training.fit import (
        BATCH_SIZE,
        LEARNING_RATE,
        PATIENCE,
        RELOAD_ATOL,
        _epoch,
        _initial_weights_sha256,
        score_clips,
    )

    model = _fresh_model(width, seed)
    parameters = model.count_params()
    if parameters != 34_054 + 128 * (width - 126):
        raise ValueError("Unexpected Dense + Attention graph")
    initial = _initial_weights_sha256(model)
    model.compile(
        optimizer=keras.optimizers.Adam(learning_rate=LEARNING_RATE),
        loss="sparse_categorical_crossentropy",
        metrics=["accuracy"],
        jit_compile=False,
    )

    rng = np.random.default_rng(seed)
    history = []
    probe = validation[0][:BATCH_SIZE]
    best, selected = -1.0, 0
    start = perf_counter_ns()
    for epoch in range(1, EPOCHS + 1):
        loss, accuracy = _epoch(model, train, lambda: None, shuffle=rng)
        val_loss, val_accuracy = _epoch(model, validation, lambda: None)
        history.append(
            {
                "epoch": epoch,
                "loss": loss,
                "accuracy": accuracy,
                "val_loss": val_loss,
                "val_accuracy": val_accuracy,
            }
        )
        if val_accuracy > best:
            best, selected = val_accuracy, epoch
            expected = model(probe, training=False).numpy()
            model.save(path)
        if epoch - selected >= PATIENCE:
            break
    training_ms = (perf_counter_ns() - start) / 1_000_000
    restored = keras.saving.load_model(path, compile=False, safe_mode=True)
    actual = restored(probe, training=False).numpy()
    if (
        restored.input_shape != (None, 30, width)
        or restored.count_params() != parameters
        or not np.isfinite(actual).all()
        or not np.allclose(actual, expected, atol=RELOAD_ATOL, rtol=0)
        or _initial_weights_sha256(restored) == initial
    ):
        raise ValueError("Invalid trained checkpoint")
    # Verify the matched score before handling any additional evaluation clips.
    matched = np.concatenate(
        [
            restored(validation[0][i : i + BATCH_SIZE], training=False).numpy()
            for i in range(0, len(validation[1]), BATCH_SIZE)
        ]
    )
    if (
        not np.isfinite(matched).all()
        or float(np.mean(matched.argmax(axis=1) == validation[1])) != best
    ):
        raise ValueError("Reloaded validation accuracy mismatch")
    x, _ = validation if scoring is None else scoring
    predictions, latencies = score_clips(restored, x, lambda: None)
    return {
        "seed": seed,
        "width": width,
        "parameters": parameters,
        "history": history,
        "epoch": selected,
        "val_accuracy": best,
        "training_ms": training_ms,
        "validation_predictions": predictions,
        "validation_inference_ms": latencies,
        "initial_weights_sha256": initial,
        "weights_changed": True,
        "reload_max_absolute_error": float(np.max(np.abs(actual - expected))),
        "sha256": digest(path),
        "size_bytes": path.stat().st_size,
    }
