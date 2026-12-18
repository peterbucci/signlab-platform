"""Synthetic paired changes. Private rows and checkpoint metadata must not enter reports."""

import json
from typing import Any

import pytest

from signlab_worker.landmark_study.metrics import PLAN_NAMES, SEEDS, summarize


def _runs(
    truth: list[int],
    matched: list[bool],
    errors: tuple[int, int, int] = (0, 0, 0),
    *,
    width: int = 126,
    available: list[bool] | None = None,
    latency: float = 1.0,
) -> dict[int, dict[str, Any]]:
    cells = {}
    for seed, count in zip(SEEDS, errors, strict=True):
        guesses = [(y + int(i < count)) % 5 for i, y in enumerate(truth)]
        supported = [g for i, g in enumerate(guesses) if available is None or available[i]]
        correct = sum(ok and guesses[i] == truth[i] for i, ok in enumerate(matched))
        cells[seed] = {
            "seed": seed,
            "width": width,
            "parameters": 128 * width,
            "size_bytes": 100 + seed,
            "training_ms": 10.0,
            "validation_predictions": supported,
            "validation_inference_ms": [latency] * len(supported),
            "val_accuracy": correct / sum(matched),
            "epoch": 1,
            "history": [{"epoch": 1}],
            "sha256": "private",
        }
    return cells


def test_common_rows_are_paired_in_order_and_unavailable_streams_count_as_misses() -> None:
    truth = list(range(5)) * 2
    masks = {"A": [True] * 10, "A-image": [True] * 10, "A-body": [True] * 10, "B": [False] * 10}
    masks["A-image"][0] = masks["A-body"][1] = False
    matched = [False, False] + [True] * 8
    runs = {
        "A": _runs(truth, matched, (3, 3, 3)),
        "A-image": _runs(truth, matched, (1, 1, 1), available=masks["A-image"]),
        "A-body": _runs(truth, matched, available=masks["A-body"]),
    }
    report = summarize(truth, runs, masks, matched)
    baseline = report["plans"]["A"]
    assert baseline["matched"]["accuracy"] == 7 / 8
    assert baseline["full"]["accuracy"] == 7 / 10
    image = report["plans"]["A-image"]
    assert image["coverage"]["available_by_sign"] == [1, 2, 2, 2, 2]
    assert image["matched"]["accuracy"] == 1
    assert image["full"]["accuracy"] == 0.9
    assert image["full"]["misses_by_sign"] == [3, 0, 0, 0, 0]
    assert image["full"]["confusion"][0] == [3, 0, 0, 0, 0]
    assert image["full"]["recall"] == [0.5, 1, 1, 1, 1]
    assert report["pairs"]["A-image"]["A"]["matched"]["gains"] == 3
    assert report["pairs"]["A-image"]["A"]["full"]["gains"] == 6
    pair = report["pairs"]["A-body"]["A-image"]["full"]
    assert pair["gains_by_sign"] == [3, 0, 0, 0, 0]
    assert pair["losses_by_sign"] == [0, 3, 0, 0, 0]
    assert pair["recall_delta"] == [0.5, -0.5, 0, 0, 0]
    assert pair["misses_delta_by_sign"] == [-3, 3, 0, 0, 0]
    assert pair["confusion_delta"][0] == [3, 0, 0, 0, 0]
    assert report["plans"]["B"]["coverage"]["available"] == 0
    assert "full" not in report["plans"]["B"] and "B" not in report["pairs"]
    saved = json.dumps(report, allow_nan=False)
    assert "private" not in saved and "validation_predictions" not in saved


def test_each_feature_is_compared_with_the_specified_reference_and_fresh_a() -> None:
    truth = list(range(5))
    shared = [True] * 5
    grid = {name: _runs(truth, shared) for name in PLAN_NAMES}
    report = summarize(truth, grid, dict.fromkeys(grid, shared), shared)
    assert report["shortlist"] == ["A"]
    assert {k: tuple(v) for k, v in report["pairs"].items()} == {
        "A-image": ("A",),
        "A-body": ("A", "A-image"),
        "A-arms": ("A", "A-body"),
        "B": ("A",),
        "C": ("A", "A-arms", "B"),
        "D": ("A", "C"),
        "A-forearm": ("A", "A-arms"),
        "C-distance": ("A", "C"),
        "C-torso": ("A", "C"),
    }


def test_seed_wins_and_one_point_threshold_are_independent() -> None:
    truth = list(range(5)) * 20
    mask = [True] * 100
    runs = {
        "A": _runs(truth, mask, (5, 5, 5)),
        "A-image": _runs(truth, mask, (3, 4, 5)),
        "A-body": _runs(truth, mask, (4, 4, 5)),
        "B": _runs(truth, mask, (1, 5, 5)),
    }
    report = summarize(truth, runs, dict.fromkeys(runs, mask), mask)
    assert report["shortlist"] == ["A", "A-image"]
    scores = report["pairs"]["A-image"]["A"]["matched"]
    assert scores["wins"] == 2
    assert scores["delta"] == 0.01
    assert scores["delta_sd"] == pytest.approx(0.01)
    assert report["plans"]["A-image"]["full"]["accuracy_sd"] == pytest.approx(0.01)
    assert not report["plans"]["B"]["eligible"]
    assert not report["plans"]["A-body"]["eligible"]


@pytest.mark.parametrize(
    ("misses", "per_sign_ok", "promote"), [(10, True, True), (11, True, False), (10, False, False)]
)
def test_full_cohort_veto_for_missing_streams(
    misses: int, per_sign_ok: bool, promote: bool
) -> None:
    truth = list(range(5)) * 200
    mask = [True] * 1000
    # All 10 gains are matched. Spread missed rows across labels or concentrate on one sign.
    for i in range(misses):
        mask[50 + (i if per_sign_ok else 5 * i)] = False
    runs = {"A": _runs(truth, mask, (10, 10, 10)), "B": _runs(truth, mask, available=mask)}
    report = summarize(truth, runs, {"A": [True] * 1000, "B": mask}, mask)
    scores = report["pairs"]["B"]["A"]
    assert scores["matched"]["delta"] > 0.01
    assert scores["full"]["recall_guard"] is per_sign_ok
    assert report["plans"]["B"]["eligible"] is promote


def test_tie_band_prefers_smaller_inputs_then_lower_latency() -> None:
    truth = list(range(5)) * 80
    mask = [True] * 400
    runs = {
        "A": _runs(truth, mask, (10, 10, 10)),
        "A-image": _runs(truth, mask, (5, 5, 5), width=130, latency=4),
        "A-body": _runs(truth, mask, (5, 5, 5), width=130, latency=3),
        "B": _runs(truth, mask, (4, 4, 4), width=252, latency=1),
    }
    runs["A-body"][44]["validation_inference_ms"] = [10.0] * 400
    report = summarize(truth, runs, dict.fromkeys(runs, mask), mask)
    assert report["shortlist"] == ["A", "A-body"]
    cost = report["plans"]["A-body"]["compute"]
    assert cost["width"] == 130 and cost["training_ms"] == 30 and cost["size_bytes"] == 144
    assert cost["median_ms"] == 3 and cost["p95_ms"] == 10
    runs["B"] = _runs(truth, mask, (3, 3, 3), width=252)
    assert summarize(truth, runs, dict.fromkeys(runs, mask), mask)["shortlist"] == ["A", "B"]


def test_refuse_wrong_intersection_missing_class_and_dropped_seed() -> None:
    truth = list(range(5))
    mask = [True] * 5
    runs = {"A": _runs(truth, mask)}
    with pytest.raises(ValueError, match="intersection"):
        summarize(truth, runs, {"A": mask}, [True] * 4 + [False])
    partial = [True] * 4 + [False]
    with pytest.raises(ValueError, match="Every sign"):
        summarize(truth, {"A": _runs(truth, partial, available=partial)}, {"A": partial}, partial)
    del runs["A"][43]
    with pytest.raises(ValueError, match="seed"):
        summarize(truth, runs, {"A": mask}, mask)


@pytest.mark.parametrize(
    ("field", "bad"),
    [
        ("seed", 44),
        ("width", 130),
        ("parameters", False),
        ("training_ms", float("inf")),
        ("validation_inference_ms", [float("nan")] * 5),
        ("validation_predictions", [False, 1, 2, 3, 4]),
        ("validation_predictions", [0, 1, 2, 3, 5]),
        ("validation_predictions", [0, 1, 2, 3]),
        ("val_accuracy", 0.75),
    ],
)
def test_refuse_malformed_checkpoints(field: str, bad: object) -> None:
    truth = list(range(5))
    mask = [True] * 5
    runs = {"A": _runs(truth, mask)}
    runs["A"][43][field] = bad
    with pytest.raises(ValueError):
        summarize(truth, runs, {"A": mask}, mask)
