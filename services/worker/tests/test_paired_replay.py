"""Synthetic development replay, with fixed raw frames and no real observations."""

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from signlab_worker.desktop_preprocessing import FloatArray, preprocess_desktop
from signlab_worker.training.inputs import LABELS
from signlab_worker.training.paired_replay import (
    _originals,
    compare_replay,
    evaluate_replay,
    load_replay,
)

PRESET = "dense-459"


def clip(start: int, label: str) -> dict[str, Any]:
    seq = [start + 2 * i for i in range(10)]
    return {
        "seq": seq,
        "time_us": [i * 33000 for i in seq],
        "xyz": np.random.default_rng(start).random((10, 63)).tolist(),
        "predictions": {
            preset: {"label": label, "score": 0.91, "inference_ms": 1.0} for preset in _originals()
        },
    }


def packet() -> dict[str, Any]:
    return {
        "format": "signlab-paired-replay/1",
        "purpose": "development",
        "detector": "signlab-desktop-detection/1",
        "diagnostic_sha256": "a" * 64,
        "originals": _originals(),
        "missing": {"signs": 0, "idle": 0, "movement": 0},
        "attempts": [
            {
                "number": 1,
                "cue": "hello",
                "excluded": False,
                "truncated": False,
                "clips": [clip(0, "hello")],
            }
        ],
    }


def write(directory: Path, data: dict[str, Any]) -> Path:
    path = directory / "paired.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


class Predictor:
    name = "dense_459"

    def __init__(self, labels: list[int]) -> None:
        # The first call is a warmup, outside the measured clip list.
        self.labels = iter([0, *labels])
        self.inputs: list[FloatArray] = []

    def __call__(self, x: FloatArray, *, training: bool) -> "Predictor":
        assert not training
        self.inputs.append(x.copy())
        return self

    def numpy(self) -> FloatArray:
        result = np.zeros((1, len(LABELS)), dtype=np.float32)
        result[0, next(self.labels)] = 1
        return result


def test_identical_observations_both_plans(tmp_path: Path) -> None:
    data = packet()
    source = load_replay(write(tmp_path, data))
    raw = np.asarray(source.attempts[0].clips[0].xyz, dtype=np.float32).reshape(-1, 21, 3)
    first, second = Predictor([1]), Predictor([0])
    a = evaluate_replay(source, first, "v1", lambda: None)
    b = evaluate_replay(source, second, "v2", lambda: None)
    np.testing.assert_array_equal(first.inputs[-1][0], preprocess_desktop(raw, version="v1"))
    np.testing.assert_array_equal(second.inputs[-1][0], preprocess_desktop(raw, version="v2"))
    summary = compare_replay(source, PRESET, a, b)
    assert summary["v2_vs_v1"] == {"improved": 1, "regressed": 0, "unchanged": 0}
    assert summary["complete"] is False
    mismatches: list[dict[str, object]] = [
        {"plan": "v1"},
        {"sidecar_sha256": "b" * 64},
        {"preset": "lstm-417"},
        {"predictions": []},
        {"predictions": [5]},
        {"inference_ms": [-1.0]},
    ]
    for mismatch in mismatches:
        with pytest.raises(ValueError):
            compare_replay(source, PRESET, a, b | mismatch)


def test_identical_first_clip_exclusions_and_control_counts(tmp_path: Path) -> None:
    data = packet()
    data["missing"]["signs"] = 2
    data["attempts"].extend(
        [
            {"number": 2, "cue": "yes", "clips": [], "truncated": False, "excluded": False},
            {
                "number": 3,
                "cue": "no",
                "clips": [clip(20, "no"), clip(40, "yes")],
                "truncated": False,
                "excluded": False,
            },
            {
                "number": 4,
                "cue": "please",
                "clips": [clip(60, "please")],
                "truncated": True,
                "excluded": True,
            },
            {
                "number": 5,
                "cue": "idle",
                "clips": [clip(80, "hello")],
                "truncated": False,
                "excluded": True,
            },
            {
                "number": 6,
                "cue": "movement",
                "clips": [clip(100, "yes")],
                "truncated": False,
                "excluded": False,
            },
        ]
    )
    source = load_replay(write(tmp_path, data))
    a = evaluate_replay(source, Predictor([0, 1, 0, 2, 0, 4]), "v1", lambda: None)
    b = evaluate_replay(source, Predictor([0, 2, 1, 2, 4, 0]), "v2", lambda: None)
    summary: dict[str, Any] = compare_replay(source, PRESET, a, b)
    assert summary["matched"] == 3
    assert summary["missing"]["signs"] == 2
    assert summary["excluded"] == 2 and summary["truncated"] == 1
    assert summary["complete"] is False
    for arm in ("original", "v1", "v2"):
        report = summary[arm]
        assert report["missed"] == 1 and report["extra"] == 1
        assert report["idle"] == report["movement"] == 1
        assert report["inference_ms"]["count"] == 6
        assert report["by_sign"]["please"]["attempts"] == 0
    assert summary["v2"]["by_sign"]["no"]["confusion"]["please"] == 1
    assert summary["v2_vs_original"] == {"improved": 0, "regressed": 1, "unchanged": 2}
    assert summary["v2_vs_v1"] == summary["v2_vs_original"]
    assert "sha256" not in json.dumps(summary) and "xyz" not in json.dumps(summary)


def test_missed_signs_do_not_get_invented_predictions(tmp_path: Path) -> None:
    data = packet()
    data["attempts"][0]["clips"] = []
    source = load_replay(write(tmp_path, data))
    model = Predictor([])
    a = evaluate_replay(source, model, "v1", lambda: None)
    b = evaluate_replay(source, model, "v2", lambda: None)
    summary: dict[str, Any] = compare_replay(source, PRESET, a, b)
    assert summary["matched"] == summary["v2"]["missed"] == 1
    assert summary["v2"]["inference_ms"] == {"count": 0, "median": None, "p95": None}
    assert not model.inputs


def test_complete_replay_requires_all_signs_and_controls(tmp_path: Path) -> None:
    data = packet()
    data["attempts"] = [
        {
            "number": i + 1,
            "cue": cue,
            "clips": [clip(20 * i, cue)] if cue in LABELS else [],
            "truncated": False,
            "excluded": False,
        }
        for i, cue in enumerate((*LABELS, "idle", "movement"))
    ]
    source = load_replay(write(tmp_path, data))
    a = evaluate_replay(source, Predictor([0] * 5), "v1", lambda: None)
    b = evaluate_replay(source, Predictor(list(range(5))), "v2", lambda: None)
    summary = compare_replay(source, PRESET, a, b)
    assert summary["complete"] and summary["matched"] == 5


@pytest.mark.parametrize(
    "bad",
    [
        "sealed",
        "hash",
        "model",
        "duplicate",
        "order",
        "short",
        "shape",
        "nan",
        "missing",
        "count",
        "detector",
    ],
)
def test_reject_unknown_or_incomplete_inputs(tmp_path: Path, bad: str) -> None:
    data = packet()
    attempt = data["attempts"][0]
    row = attempt["clips"][0]
    if bad == "sealed":
        data["purpose"] = "sealed"
    elif bad == "hash":
        data["originals"][PRESET] = "0" * 64
    elif bad == "model":
        del row["predictions"][PRESET]
    elif bad == "duplicate":
        data["attempts"].append(attempt)
    elif bad == "order":
        row["seq"][3] = row["seq"][2]
    elif bad == "short":
        for key in ("seq", "time_us", "xyz"):
            row[key].pop()
    elif bad == "shape":
        row["xyz"][0].append(1.0)
    elif bad == "nan":
        row["xyz"][0][1] = float("nan")
    elif bad == "missing":
        data["missing"]["signs"] = 60
    elif bad == "count":
        row["time_us"].append(99_999_999)
    else:
        data["detector"] = "changed"
    with pytest.raises(ValueError):
        load_replay(write(tmp_path, data))
