"""Seeded, bounded Keras optimization in a dedicated CPU worker."""

from collections.abc import Callable
from pathlib import Path

import keras
import numpy as np
import tensorflow as tf

from .graphs import build_model
from .inputs import Examples, Prepared
from .records import Settings, digest

BATCH_SIZE = 32
PATIENCE = 8
LEARNING_RATE = 0.0003
RELOAD_ATOL = 1e-6


def _epoch(
    model: keras.Model,
    examples: Examples,
    check: Callable[[], None],
    *,
    shuffle: np.random.Generator | None = None,
) -> tuple[float, float]:
    # Explicit batches avoid unbounded tf.data thread pools. Keras accumulates metrics
    # across batches until reset, including the correct weight for a short last batch.
    x, y = examples
    indices = np.arange(len(y))
    step = model.test_on_batch
    if shuffle is not None:
        shuffle.shuffle(indices)
        step = model.train_on_batch
    model.reset_metrics()
    for start in range(0, len(y), BATCH_SIZE):
        check()
        batch = indices[start : start + BATCH_SIZE]
        metrics = step(x[batch], y[batch], return_dict=True)
        loss, accuracy = float(metrics["loss"]), float(metrics["accuracy"])
        if not np.isfinite([loss, accuracy]).all():
            raise FloatingPointError("Nonfinite epoch metrics")
    return loss, accuracy


def fit(
    settings: Settings,
    data: Prepared,
    checkpoint: Path,
    check: Callable[[], None],
    report_epoch: Callable[[dict[str, float], int], None],
) -> dict[str, object]:
    tf.config.threading.set_intra_op_parallelism_threads(settings.threads)
    tf.config.threading.set_inter_op_parallelism_threads(1)
    tf.config.experimental.enable_op_determinism()
    keras.utils.set_random_seed(settings.seed)
    rng = np.random.default_rng(settings.seed)
    model = build_model(settings.preset)
    model.compile(
        optimizer=keras.optimizers.Adam(learning_rate=LEARNING_RATE),
        loss="sparse_categorical_crossentropy",
        metrics=["accuracy"],
        jit_compile=False,
    )
    best_accuracy = -1.0
    best_epoch = 0
    probe = data.validation[0][:BATCH_SIZE]
    for epoch in range(1, settings.epochs + 1):
        loss, accuracy = _epoch(model, data.train, check, shuffle=rng)
        val_loss, val_accuracy = _epoch(model, data.validation, check)
        check()
        if val_accuracy > best_accuracy:
            best_accuracy, best_epoch = val_accuracy, epoch
            expected = model(probe, training=False).numpy()
            model.save(checkpoint)
        report_epoch(
            {
                "epoch": epoch,
                "loss": loss,
                "accuracy": accuracy,
                "val_loss": val_loss,
                "val_accuracy": val_accuracy,
            },
            best_epoch,
        )
        if epoch - best_epoch >= PATIENCE:
            break

    check()
    restored = keras.saving.load_model(checkpoint, compile=False, safe_mode=True)
    actual = restored(probe, training=False).numpy()
    if not np.isfinite(actual).all() or not np.allclose(actual, expected, atol=RELOAD_ATOL, rtol=0):
        raise ValueError("Checkpoint prediction mismatch")
    return {
        "file": "best.keras",
        "sha256": digest(checkpoint),
        "size_bytes": checkpoint.stat().st_size,
        "parameters": model.count_params(),
        "epoch": best_epoch,
        "val_accuracy": best_accuracy,
        "reload_max_absolute_error": float(np.max(np.abs(actual - expected))),
    }
