"""Seeded, bounded Keras optimization in a dedicated CPU worker."""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from pathlib import Path
from time import perf_counter_ns
from typing import TYPE_CHECKING

import keras
import numpy as np
import tensorflow as tf

from signlab_worker.desktop_preprocessing import FloatArray

from .eligibility import read_bounded
from .graphs import build_model
from .inputs import LABELS, Examples, Prepared
from .records import Settings, digest

if TYPE_CHECKING:
    from .paired_replay import Replay
    from .registry import Experiment

BATCH_SIZE = 32
PATIENCE = 8
LEARNING_RATE = 0.0003
RELOAD_ATOL = 1e-6


def _initial_weights_sha256(model: keras.Model) -> str:
    """Hash tensor contents in graph order, independent of Keras file metadata."""
    fingerprint = hashlib.sha256()
    for array in model.get_weights():
        fingerprint.update(f"{array.dtype.str}:{array.shape}\n".encode("ascii"))
        fingerprint.update(array.tobytes())
    return fingerprint.hexdigest()


def _share_initial_weights(model: keras.Model, path: Path) -> None:
    """Copy only fresh tensors between sequential jobs in a private temporary directory."""
    tensors = model.get_weights()
    if not path.exists():
        # No checkpoint, labels, optimizer state or fitted tensors cross this boundary.
        with path.open("xb") as stream:
            for tensor in tensors:
                stream.write(tensor.tobytes())
        return

    # Use only the second fresh graph's shapes and dtypes. Never deserialize a model here.
    expected = sum(tensor.nbytes for tensor in tensors)
    raw = read_bounded(path, expected)
    if len(raw) != expected:
        raise ValueError("Incomplete initialization")
    offset = 0
    for tensor in tensors:
        values = np.frombuffer(raw, dtype=tensor.dtype, count=tensor.size, offset=offset)
        tensor[...] = values.reshape(tensor.shape)
        offset += tensor.nbytes
    model.set_weights(tensors)


def score_clips(
    model: keras.Model, x: FloatArray, check: Callable[[], None]
) -> tuple[list[int], list[float]]:
    """Return first-maximum classes and warmed single-clip CPU times in input order."""
    if len(x) == 0:
        return [], []
    check()
    model(x[:1], training=False).numpy()
    predictions: list[int] = []
    latencies: list[float] = []
    for index in range(len(x)):
        check()
        clip = x[index : index + 1]
        started = perf_counter_ns()
        scores = model(clip, training=False).numpy()
        latencies.append((perf_counter_ns() - started) / 1_000_000)
        if scores.shape != (1, len(LABELS)) or not np.isfinite(scores).all():
            raise ValueError("Invalid validation prediction")
        predictions.append(int(np.argmax(scores[0])))
    return predictions, latencies


def _epoch(
    model: keras.Model,
    examples: Examples,
    check: Callable[[], None],
    *,
    shuffle: np.random.Generator | None = None,
) -> tuple[float, float]:
    # Keras versions differ in whether batch calls reset their metrics. Isolate each
    # batch and count examples explicitly so a short final batch has its true weight.
    x, y = examples
    indices = np.arange(len(y))
    step = model.test_on_batch
    if shuffle is not None:
        shuffle.shuffle(indices)
        step = model.train_on_batch
    total_loss = 0.0
    correct = 0
    for start in range(0, len(y), BATCH_SIZE):
        check()
        batch = indices[start : start + BATCH_SIZE]
        model.reset_metrics()
        metrics = step(x[batch], y[batch], return_dict=True)
        loss, accuracy = float(metrics["loss"]), float(metrics["accuracy"])
        if not np.isfinite([loss, accuracy]).all():
            raise FloatingPointError("Nonfinite epoch metrics")
        total_loss += loss * len(batch)
        correct += round(accuracy * len(batch))
    return total_loss / len(y), correct / len(y)


def fit(
    settings: Settings | Experiment,
    data: Prepared,
    checkpoint: Path,
    check: Callable[[], None],
    report_epoch: Callable[[dict[str, float], int], None],
    *,
    replay: Replay | None = None,
    shared_initial: Path | None = None,
) -> dict[str, object]:
    tf.config.threading.set_intra_op_parallelism_threads(settings.threads)
    tf.config.threading.set_inter_op_parallelism_threads(1)
    tf.config.experimental.enable_op_determinism()
    keras.utils.set_random_seed(settings.seed)
    rng = np.random.default_rng(settings.seed)
    graph = None
    if isinstance(settings, Settings):
        model = build_model(settings.preset)
    else:
        from .registry import build, summary, validate_examples

        if shared_initial is not None or replay is not None:
            raise ValueError("Shared initialization and replay belong to the desktop study")
        validate_examples(data)
        model = build(settings.architecture)
        graph = summary(model, settings.architecture)
    seeded_weights = _initial_weights_sha256(model)
    if shared_initial is not None:
        _share_initial_weights(model, shared_initial)
    initial_weights = _initial_weights_sha256(model)
    model.compile(
        optimizer=keras.optimizers.Adam(learning_rate=LEARNING_RATE),
        loss="sparse_categorical_crossentropy",
        metrics=["accuracy"],
        jit_compile=False,
    )
    best_accuracy = -1.0
    best_epoch = 0
    probe = data.validation[0][:BATCH_SIZE]
    started = perf_counter_ns()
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

    # Includes epoch validation and checkpoint writes. Excludes setup and replay.
    training_ms = (perf_counter_ns() - started) / 1_000_000
    check()
    restored = keras.saving.load_model(checkpoint, compile=False, safe_mode=True)
    actual = restored(probe, training=False).numpy()
    if not np.isfinite(actual).all() or not np.allclose(actual, expected, atol=RELOAD_ATOL, rtol=0):
        raise ValueError("Checkpoint prediction mismatch")
    predictions, latencies = score_clips(restored, data.validation[0], check)
    accuracy = float(np.mean(np.asarray(predictions) == data.validation[1]))
    if abs(accuracy - best_accuracy) > RELOAD_ATOL:
        raise ValueError("Reloaded validation accuracy mismatch")
    selected: dict[str, object] = {
        "file": "best.keras",
        "sha256": digest(checkpoint),
        "size_bytes": checkpoint.stat().st_size,
        "parameters": model.count_params(),
        "epoch": best_epoch,
        "val_accuracy": best_accuracy,
        "seeded_weights_sha256": seeded_weights,
        "initial_weights_sha256": initial_weights,
        "training_ms": training_ms,
        "validation_predictions": predictions,
        "validation_inference_ms": latencies,
        "reload_max_absolute_error": float(np.max(np.abs(actual - expected))),
    }
    if graph is not None:
        if isinstance(settings, Settings) or summary(restored, settings.architecture) != graph:
            raise ValueError("Checkpoint graph changed")
        selected["weights_changed"] = _initial_weights_sha256(restored) != initial_weights
        selected["graph"] = graph
    if replay is not None:
        from .paired_replay import evaluate_replay

        check()
        selected["replay"] = evaluate_replay(replay, restored, settings.plan, check)
    return selected
