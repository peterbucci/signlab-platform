"""Synthetic #76 validation, refitting, and held-out scoring checks."""

import multiprocessing
from pathlib import Path

import numpy as np
import pytest

from signlab_worker.landmark_study.fit import fit_cell
from signlab_worker.training.inputs import Examples
from signlab_worker.training.records import digest

X = np.ones((5, 30, 126), dtype=np.float32)
Y = np.arange(5, dtype=np.int64)


@pytest.mark.parametrize(
    "bad",
    [
        (X.astype(np.float64), Y),
        (X, Y.astype(np.int32)),
        (X, Y[:, None]),
        (X[:, :-1], Y),
        (X[:, :, :-1], Y),
        (np.zeros((5, 30, 130), dtype=np.float32), Y),
        (np.full_like(X, np.nan), Y),
        (np.full_like(X, np.inf), Y),
        (np.ma.array(X), Y),
        (X, np.ma.array(Y)),
        (X[:-1], Y[:-1]),
        (X, Y + 1),
    ],
)
def test_reject_malformed_inputs_before_training(bad: Examples, tmp_path: Path) -> None:
    good = (X, Y)
    for sets in ((bad, good, good), (good, bad, good), (good, good, bad)):
        with pytest.raises(ValueError, match="inputs"):
            fit_cell(*sets[:2], seed=42, checkpoint=tmp_path / "best.keras", scoring=sets[2])
    assert not list(tmp_path.iterdir())


def test_seed_and_existing_checkpoint_are_protected(tmp_path: Path) -> None:
    path = tmp_path / "best.keras"
    with pytest.raises(ValueError, match="seed"):
        fit_cell((X, Y), (X, Y), seed=41, checkpoint=path)
    path.write_bytes(b"preserve")
    with pytest.raises(ValueError, match="fresh"):
        fit_cell((X, Y), (X, Y), seed=42, checkpoint=path)
    assert path.read_bytes() == b"preserve"


def _exercise_cells(directory: Path) -> None:
    rng = np.random.default_rng(25)
    x = rng.standard_normal((45, 30, 130), dtype=np.float32)
    y = np.arange(45, dtype=np.int64) % 5
    train = x[:35], y[:35]
    validation = x[35:40], y[35:40]
    # Include five additional clips in a different order only after checkpoint selection.
    scoring = x[35:][::-1], y[35:][::-1]
    first = fit_cell(train, validation, seed=42, checkpoint=directory / "first.keras")
    path = directory / "second.keras"
    repeat = fit_cell(train, validation, seed=42, checkpoint=path, scoring=scoring)
    assert first["initial_weights_sha256"] == repeat["initial_weights_sha256"]
    assert first["history"] == repeat["history"]
    assert first["validation_predictions"] == repeat["validation_predictions"][::-1][:5]
    assert repeat["sha256"] == digest(path)
    assert repeat["weights_changed"] and repeat["training_ms"] > 0
    assert repeat["parameters"] == 34_566
    assert repeat["reload_max_absolute_error"] <= 1e-6
    assert len(repeat["validation_inference_ms"]) == 10
    assert min(repeat["validation_inference_ms"]) > 0
    history = repeat["history"]
    best = max(history, key=lambda row: row["val_accuracy"])
    assert repeat["val_accuracy"] == best["val_accuracy"]
    assert repeat["epoch"] == best["epoch"]
    assert len(history) == min(30, best["epoch"] + 8)

    import keras

    from signlab_worker.training.fit import _initial_weights_sha256
    from signlab_worker.training.registry import build, preset

    reloaded = keras.saving.load_model(path, compile=False, safe_mode=True)
    predicted = reloaded(scoring[0], training=False).numpy().argmax(axis=1)
    np.testing.assert_array_equal(predicted, repeat["validation_predictions"])
    baseline = fit_cell(
        (x[:35, :, :126], y[:35]),
        (x[35:40, :, :126], y[35:40]),
        seed=42,
        checkpoint=directory / "reference.keras",
    )
    keras.utils.set_random_seed(42)
    assert baseline["parameters"] == 34_054
    assert baseline["initial_weights_sha256"] == _initial_weights_sha256(
        build(preset("dense-459-v1"))
    )


def test_fresh_sequential_fits_and_extra_scoring_in_dedicated_worker(tmp_path: Path) -> None:
    process = multiprocessing.get_context("spawn").Process(target=_exercise_cells, args=(tmp_path,))
    process.start()
    try:
        process.join(180)
        assert process.exitcode == 0
    finally:
        if process.is_alive():
            process.terminate()
            process.join()
