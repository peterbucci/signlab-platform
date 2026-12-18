"""Synthetic checks for each of the #100 classifier and input combinations."""

import multiprocessing
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest

from signlab_worker.cross_study import fit
from signlab_worker.training.records import digest

COUNTS = {
    "dense-459-v1": (34_054, 34_694),
    "mamba-v1": (23_957, 24_197),
    "cnn-transformer-v1": (58_181, 59_141),
}


@pytest.mark.parametrize(
    ("family", "width", "seed"),
    [
        ("gru-v1", 126, 42),
        ("mamba", 126, 42),
        ("mamba-v1", 130, 42),
        ("cnn-transformer-v1", 132, 42),
        ("dense-459-v1", 126, 41),
    ],
)
def test_refuse_unplanned_cells(tmp_path: Path, family: str, width: int, seed: int) -> None:
    pair = np.ones((5, 30, width), dtype=np.float32), np.arange(5, dtype=np.int64)
    with pytest.raises(ValueError):
        fit.fit_cell(
            pair,
            pair,
            family=family,
            seed=seed,
            scoring=pair,
            checkpoint=tmp_path / "best.keras",
        )
    assert not list(tmp_path.iterdir())


def test_incompatible_scoring_rows_or_existing_checkpoint_fail_before_fit(tmp_path: Path) -> None:
    x = np.ones((5, 30, 131), dtype=np.float32)
    y = np.arange(5, dtype=np.int64)
    path = tmp_path / "best.keras"
    for bad in (x[:, :, :126], np.full_like(x, np.nan), np.ma.array(x)):
        with pytest.raises(ValueError, match="inputs"):
            fit.fit_cell(
                (x, y), (x, y), family="mamba-v1", seed=42, checkpoint=path, scoring=(bad, y)
            )
    path.write_bytes(b"preserve")
    with pytest.raises(ValueError, match="fresh"):
        fit.fit_cell((x, y), (x, y), family="mamba-v1", seed=42, checkpoint=path, scoring=(x, y))
    assert path.read_bytes() == b"preserve"


def _exercise(directory: Path) -> None:
    # Limit the synthetic grid in this isolated process only.
    with patch.object(fit, "EPOCHS", 2):
        _grid(directory)


def _grid(directory: Path) -> None:
    rng = np.random.default_rng(100)
    x = rng.standard_normal((20, 30, 131), dtype=np.float32)
    y = np.arange(20, dtype=np.int64) % 5
    x[:, :, -1] = 1
    body = x.copy()
    body[:, :, 126:130] *= -1
    assert tuple(COUNTS) == fit.FAMILIES
    for family in fit.FAMILIES:
        starts, ends = [], []
        for i, data in enumerate((x[:, :, :126], x, body)):
            path = directory / f"{family}-{i}.keras"
            # The extra five rows and reversed scoring order must not affect epoch selection.
            scoring = data[10:][::-1], y[10:][::-1]
            result = fit.fit_cell(
                (data[:10], y[:10]),
                (data[10:15], y[10:15]),
                family=family,
                seed=42,
                checkpoint=path,
                scoring=scoring,
            )
            assert result["parameters"] == COUNTS[family][min(i, 1)]
            assert result["width"] == data.shape[2]
            assert result["sha256"] == digest(path)
            assert result["weights_changed"]
            assert result["reload_max_absolute_error"] <= 1e-6
            assert len(result["validation_inference_ms"]) == 10
            assert min(result["validation_inference_ms"]) > 0
            best = max(result["history"], key=lambda row: row["val_accuracy"])
            assert result["epoch"] == best["epoch"]

            import keras

            from signlab_worker.training.fit import _initial_weights_sha256

            restored = keras.saving.load_model(path, compile=False, safe_mode=True)
            predicted = restored(scoring[0], training=False).numpy().argmax(axis=1)
            np.testing.assert_array_equal(predicted, result["validation_predictions"])
            assert float(np.mean(predicted[::-1][:5] == y[10:15])) == best["val_accuracy"]
            starts.append(result["initial_weights_sha256"])
            ends.append(_initial_weights_sha256(restored))
        # Equal-width arms restart from the same seeded draw. Training is independent.
        assert starts[0] != starts[1] == starts[2]
        assert len(set(ends)) == 3


def test_nine_fresh_native_models_reload_and_score_in_order(tmp_path: Path) -> None:
    process = multiprocessing.get_context("spawn").Process(target=_exercise, args=(tmp_path,))
    process.start()
    try:
        process.join(180)
        assert process.exitcode == 0
    finally:
        if process.is_alive():
            process.terminate()
            process.join()
