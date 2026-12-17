"""Synthetic CPU serving checks. Keep all weights in disposable scratch space."""

from pathlib import Path

import numpy as np
import pytest

from signlab_worker.training.export_check import EXPORT_ATOL, _compare, verify_export
from signlab_worker.training.graphs import build_model


def test_synthetic_export_is_ephemeral(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import tensorflow as tf

    model = build_model("dense-459")
    batch = np.random.default_rng(11).standard_normal((3, 30, 126), dtype=np.float32)
    assert 0 <= verify_export(model, batch, tmp_path) <= EXPORT_ATOL
    assert not list(tmp_path.iterdir())

    def fail_load(path: str) -> None:
        assert (Path(path) / "saved_model.pb").is_file()
        raise ValueError("Load failed")

    monkeypatch.setattr(tf.saved_model, "load", fail_load)
    with pytest.raises(ValueError, match="Load failed"):
        verify_export(model, batch, tmp_path)
    assert not list(tmp_path.iterdir())


def test_rejects_invalid_serving_input_before_export(tmp_path: Path) -> None:
    model = build_model("dense-459")
    for batch in (
        np.zeros((0, 30, 126), dtype=np.float32),
        np.zeros((33, 30, 126), dtype=np.float32),
        np.zeros((1, 64, 126), dtype=np.float32),
        np.full((1, 30, 126), np.nan, dtype=np.float32),
    ):
        with pytest.raises(ValueError, match="desktop examples"):
            verify_export(model, batch, tmp_path)
    assert not list(tmp_path.iterdir())


def test_serving_parity_checks_each_probability_and_first_maximum() -> None:
    expected = np.array([[0.5, 0.5, 0, 0, 0], [0.1, 0.9, 0, 0, 0]], dtype=np.float32)
    actual = expected.copy()
    actual[1, :2] += [1e-6, -1e-6]
    assert 0 < _compare(expected, actual, 2) < EXPORT_ATOL
    for row, shift in ((0, 1e-6), (1, 1e-3)):
        actual = expected.copy()
        actual[row, :2] += [-shift, shift]
        with pytest.raises(ValueError, match="mismatch"):
            _compare(expected, actual, 2)
    for invalid in (expected[:, :4], expected * 0.5, expected * np.nan, expected + 1):
        with pytest.raises(ValueError, match="Invalid"):
            _compare(expected, invalid, 2)
