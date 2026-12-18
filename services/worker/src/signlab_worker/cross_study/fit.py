"""Refit #99 graphs on the two complete model input layouts from #76."""

from __future__ import annotations

import os
from pathlib import Path
from shutil import copyfileobj
from tempfile import TemporaryDirectory
from time import perf_counter_ns
from typing import TYPE_CHECKING, Any

import numpy as np

from signlab_worker.comparison.protocol import THREADS
from signlab_worker.landmark_study.fit import EPOCHS, _width
from signlab_worker.landmark_study.metrics import SEEDS
from signlab_worker.training.inputs import LABELS, Examples
from signlab_worker.training.records import digest
from signlab_worker.training.registry import build, preset
from signlab_worker.training.runner import _configure_cpu

if TYPE_CHECKING:
    import keras

FAMILIES = ("dense-459-v1", "mamba-v1", "cnn-transformer-v1")
# Base count and added coefficients per channel in the first projection.
# CNN mixes three time points per output, the other projections mix one.
_PROJECTIONS = {
    "dense-459-v1": (34_054, 128),
    "mamba-v1": (23_957, 48),
    "cnn-transformer-v1": (58_181, 3 * 64),
}


def expected_parameters(family: str, width: int) -> int:
    if family not in FAMILIES or type(width) is not int or width not in (126, 131):
        raise ValueError("Unsupported study graph or input width")
    base, extra = _PROJECTIONS[family]
    return base + extra * (width - 126)


def _fresh_model(family: str, width: int, seed: int) -> keras.Model:
    import keras
    import tensorflow as tf

    tf.config.threading.set_intra_op_parallelism_threads(THREADS)
    tf.config.threading.set_inter_op_parallelism_threads(1)
    tf.config.experimental.enable_op_determinism()
    keras.utils.clear_session()
    keras.utils.set_random_seed(seed)
    reference = build(preset(family))
    if width == 126:
        return reference
    # Rebuild from the preset with fresh initializers, changing only the input width.
    keras.utils.set_random_seed(seed)
    inputs = keras.Input(shape=(30, width), dtype="float32", name="input")
    return keras.models.clone_model(reference, input_tensors=inputs)


def fit_cell(
    train: Examples,
    validation: Examples,
    *,
    family: str,
    seed: int,
    checkpoint: Path,
    scoring: Examples,
) -> dict[str, Any]:
    """Select on matched validation, then score every eligible validation clip in order."""
    if type(seed) is not int or seed not in SEEDS:
        raise ValueError("Unexpected study seed")
    width = _width(train, validation, scoring)
    parameters = expected_parameters(family, width)
    if checkpoint.suffix != ".keras" or checkpoint.exists() or checkpoint.is_symlink():
        raise ValueError("Expected a fresh .keras checkpoint")
    _configure_cpu(THREADS)
    with TemporaryDirectory(dir=checkpoint.parent) as staging:
        os.environ["KERAS_HOME"] = staging
        path = Path(staging) / "best.keras"
        model = _fresh_model(family, width, seed)
        if (
            model.input_shape != (None, 30, width)
            or model.output_shape != (None, len(LABELS))
            or model.count_params() != parameters
        ):
            raise ValueError("Incompatible study graph")
        result = _fit(model, train, validation, seed, path, scoring)
        with path.open("rb") as source, checkpoint.open("xb") as output:
            copyfileobj(source, output)
        if digest(checkpoint) != result["sha256"]:
            raise ValueError("Checkpoint publication mismatch")
        return result


def _fit(
    model: keras.Model,
    train: Examples,
    validation: Examples,
    seed: int,
    path: Path,
    scoring: Examples,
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
        restored.name != model.name
        or restored.input_shape != model.input_shape
        or restored.output_shape != model.output_shape
        or restored.count_params() != model.count_params()
        or [type(op) for op in restored.operations] != [type(op) for op in model.operations]
        or not np.isfinite(actual).all()
        or not np.allclose(actual, expected, atol=RELOAD_ATOL, rtol=0)
        or _initial_weights_sha256(restored) == initial
    ):
        raise ValueError("Invalid trained checkpoint")
    x, y = validation
    matched = np.concatenate(
        [
            restored(x[i : i + BATCH_SIZE], training=False).numpy()
            for i in range(0, len(y), BATCH_SIZE)
        ]
    )
    if not np.isfinite(matched).all() or float(np.mean(matched.argmax(axis=1) == y)) != best:
        raise ValueError("Reloaded validation accuracy mismatch")
    predictions, latencies = score_clips(restored, scoring[0], lambda: None)
    return {
        "seed": seed,
        "width": model.input_shape[-1],
        "parameters": model.count_params(),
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
