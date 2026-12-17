"""Exercise the pre-cache gate and preview using invented hand observations only."""

from itertools import combinations
from pathlib import Path
from typing import cast

import numpy as np
import pytest

from signlab_worker import desktop_preprocessing as desktop
from signlab_worker.desktop_preprocessing import DesktopVersion, FloatArray
from signlab_worker.features.desktop import desktop_preview, verify_desktop


@pytest.mark.parametrize("version", ["v1", "v2"])
def test_preview_traces_the_same_transform_as_training(version: DesktopVersion) -> None:
    verify_desktop(version)
    hand = np.random.default_rng(24).random((13, 21, 3), dtype=np.float32)
    hand.flags.writeable = False
    stages = desktop_preview(hand, version=version)
    assert [name for name, _ in stages] == [
        "resample",
        "center",
        "scale",
        "smooth",
        "append-velocity",
        "standardize",
    ]
    arrays = [values for _, values in stages]
    assert [a.shape for a in arrays] == [(30, 63)] * 4 + [(30, 126)] * 2
    assert all(a.dtype == np.float32 and np.isfinite(a).all() for a in arrays)
    assert all(not np.shares_memory(a, b) for a, b in combinations([hand, *arrays], 2))
    sampled, centered, scaled, smoothed, joined, result = arrays
    np.testing.assert_array_equal(sampled[[0, -1]], hand[[0, -1]].reshape(2, 63))
    if version == "v2":
        points = sampled.reshape(30, 21, 3)
        np.testing.assert_array_equal(centered.reshape(30, 21, 3), points - points[:, :1])
        np.testing.assert_allclose(np.linalg.norm(scaled[:, 27:30], axis=1), 1, atol=1e-6)
    np.testing.assert_array_equal(joined[:, :63], smoothed)
    np.testing.assert_array_equal(joined[:, 63:], np.gradient(smoothed, axis=0))
    np.testing.assert_array_equal(result, desktop.preprocess_desktop(hand, version=version))


@pytest.mark.parametrize("filename", ["desktop-pos-vel-30-v2.json", "feature-goldens.json"])
def test_contract_or_fixture_drift_is_rejected(
    filename: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for name in ("desktop-pos-vel-30-v2.json", "feature-goldens.json"):
        (tmp_path / name).write_bytes((desktop._CONTRACTS / name).read_bytes())
    monkeypatch.setattr(desktop, "_CONTRACTS", tmp_path)
    verify_desktop("v2")
    (tmp_path / filename).write_bytes(b"{}")
    with pytest.raises(ValueError, match="Changed"):
        verify_desktop("v2")


def test_rejects_unknown_version_and_changed_active_plan(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(ValueError, match="version"):
        verify_desktop(cast(DesktopVersion, "v3"))
    monkeypatch.setitem(desktop._PLANS, "v2", desktop._PLANS["v1"])
    with pytest.raises(ValueError, match="Loaded"):
        verify_desktop("v2")


@pytest.mark.parametrize("failure", ["shape", "dtype", "order", "value"])
def test_worker_drift_fails_before_cache(failure: str, monkeypatch: pytest.MonkeyPatch) -> None:
    original = desktop.preprocess_desktop

    def changed(hand: FloatArray, *, version: DesktopVersion) -> FloatArray:
        result = original(hand, version=version)
        if len(hand) != 43:
            return result
        if failure == "shape":
            return result.reshape(15, 252)
        if failure == "dtype":
            return cast(FloatArray, result.astype(np.float64))
        if failure == "order":
            return np.asfortranarray(result)
        result[-1, -1] += 1
        return result

    monkeypatch.setattr(desktop, "preprocess_desktop", changed)
    with pytest.raises(ValueError, match="parity"):
        verify_desktop("v2")


def test_preview_rejects_cached_features_and_short_hand() -> None:
    with pytest.raises(ValueError, match="shape"):
        desktop_preview(np.zeros((30, 126), dtype=np.float32), version="v2")
    with pytest.raises(ValueError, match="Too few"):
        desktop_preview(np.zeros((9, 21, 3), dtype=np.float32), version="v1")
