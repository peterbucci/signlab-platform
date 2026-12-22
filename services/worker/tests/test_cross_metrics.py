"""Nine cells on the same synthetic validation clips, with controlled errors and misses."""

import json
from typing import Any

import pytest

from signlab_worker.cross_study.fit import FAMILIES, expected_parameters
from signlab_worker.cross_study.metrics import BASELINE, CELLS, PLANS, RULES, key, summarize
from signlab_worker.landmark_study.metrics import SEEDS

DENSE, MAMBA, CNN = FAMILIES
IMAGE = key(DENSE, "A-image")
BODY = key(DENSE, "A-body")
Grid = dict[str, dict[int, dict[str, Any]]]


def _grid(
    counts: dict[str, tuple[int, int, int]],
    n: int = 100,
    missing: range = range(0),
) -> tuple[list[int], Grid, dict[str, list[bool]], list[bool]]:
    truth = [i % 5 for i in range(n)]
    masks = {plan: [True] * n for plan in PLANS}
    matched = masks["A-body"]
    for i in missing:
        matched[i] = False
    runs: Grid = {}
    for name, (family, plan) in CELLS.items():
        runs[name] = {}
        width = 126 if plan == "A" else 131
        for seed, errors in zip(SEEDS, counts.get(name, (5, 5, 5)), strict=True):
            # Use a cyclic permutation that includes Hello -> Thank you.
            guesses = [(y + 3 * int(i < errors)) % 5 for i, y in enumerate(truth)]
            predicted = [g for i, g in enumerate(guesses) if masks[plan][i]]
            correct = sum(g == truth[i] and matched[i] for i, g in enumerate(guesses))
            runs[name][seed] = {
                "seed": seed,
                "width": width,
                "parameters": expected_parameters(family, width),
                "history": [{"epoch": 1}],
                "epoch": 1,
                "size_bytes": 100 + seed,
                "training_ms": 2100,
                "peak_bytes": 10000 + seed,
                "cpu_seconds": 3,
                "wall_seconds": 4,
                "validation_predictions": predicted,
                "validation_inference_ms": [1.5] * len(predicted),
                "val_accuracy": correct / sum(matched),
                "private": "do not export",
            }
    return truth, runs, masks, list(matched)


def test_factorial_contrasts_rankings_and_privacy() -> None:
    mamba = key(MAMBA, "A")
    cnn_image = key(CNN, "A-image")
    report = summarize(*_grid({mamba: (3, 3, 3), cnn_image: (1, 1, 1)}))
    contrasts = {(name, ref) for name, refs in report["pairs"].items() for ref in refs}
    assert len(report["cells"]) == 9
    assert len(contrasts) == 22
    assert all((name, BASELINE) in contrasts for name in CELLS if name != BASELINE)
    for a, (model, plan) in CELLS.items():
        for b, (other, feature) in CELLS.items():
            if a != b and (model == other or plan == feature):
                assert ((a, b) in contrasts) != ((b, a) in contrasts)
    for cohort in ("matched", "full"):
        assert report["rankings"][cohort]["A"][0] == mamba
        assert report["rankings"][cohort]["A-image"][0] == cnn_image
    assert report["shortlist"] == [BASELINE, cnn_image]
    assert report["pairs"][cnn_image][IMAGE]["matched"]["gains"] == 12
    assert report["pairs"][cnn_image][key(CNN, "A")]["matched"]["delta"] == 0.04
    assert report["pairs"][cnn_image][BASELINE]["matched"]["wins"] == 3
    saved = json.dumps(report, allow_nan=False)
    assert "do not export" not in saved and "validation_predictions" not in saved


def test_seed_variability_cost_and_shared_coverage() -> None:
    report = summarize(*_grid({BODY: (0, 1, 2)}, missing=range(99, 100)))
    cell = report["cells"][BODY]
    assert cell["coverage"]["available_by_sign"] == [20, 20, 20, 20, 19]
    assert cell["matched"]["count"] == 99
    assert cell["matched"]["accuracy_sd"] == pytest.approx(1 / 99)
    assert cell["full"]["count"] == 100
    assert cell["full"]["recall"][4] == 0.95
    assert cell["full"]["misses_by_sign"] == [0, 0, 0, 0, 3]
    assert cell["full"]["confusion"][0][3] == 2
    assert cell["full"]["seeds"][0]["recall"][0] == 1
    assert cell["full"]["seeds"][1]["confusion"][0][3] == 1
    assert cell["full"]["seeds"][2]["misses_by_sign"][4] == 1
    assert cell["full"]["recall_sd"][0] == pytest.approx(0.05 / 3**0.5)
    cost = cell["compute"]
    assert (cost["cpu_seconds"], cost["wall_seconds"], cost["peak_bytes"]) == (9, 12, 10044)
    assert cost["training_ms"] == 6300 and cost["size_bytes"] == 144
    assert cost["median_ms"] == cost["p95_ms"] == 1.5
    pair = report["pairs"][BODY][IMAGE]
    assert pair["matched"]["gains"] == 12 and pair["matched"]["losses"] == 0
    assert pair["full"]["losses"] == 3
    assert pair["full"]["confusion_delta"][0][3] == -1
    assert pair["full"]["misses_delta_by_sign"] == [0, 0, 0, 0, 3]


def test_inclusive_gain_threshold_requires_two_wins() -> None:
    runs = {IMAGE: (3, 4, 5), BODY: (2, 5, 5), key(MAMBA, "A"): (4, 4, 5)}
    report = summarize(*_grid(runs))
    assert report["shortlist"] == [BASELINE, IMAGE]
    assert report["cells"][IMAGE]["eligible"]
    assert not report["cells"][BODY]["eligible"]
    assert not report["cells"][key(MAMBA, "A")]["eligible"]
    assert summarize(*_grid({}))["shortlist"] == [BASELINE]


@pytest.mark.parametrize(
    ("missing", "allowed"),
    [(range(50, 60), True), (range(50, 61), False), (range(50, 100, 5), False)],
)
def test_full_accuracy_or_single_sign_recall_can_veto(missing: range, allowed: bool) -> None:
    runs = {name: (10, 10, 10) for name in CELLS}
    runs[BODY] = (0, 0, 0)
    report = summarize(*_grid(runs, n=1000, missing=missing))
    assert report["pairs"][BODY][BASELINE]["matched"]["delta"] > 0.01
    assert report["cells"][BODY]["eligible"] is allowed
    assert report["shortlist"] == ([BASELINE, BODY] if allowed else [BASELINE])


@pytest.mark.parametrize(("errors", "winner"), [(3, IMAGE), (2, key(MAMBA, "A-body"))])
def test_tie_band_prefers_one_stream_then_fewer_parameters(errors: int, winner: str) -> None:
    runs = {name: (10, 10, 10) for name in CELLS}
    runs.update({IMAGE: (4, 4, 4), key(CNN, "A"): (4, 4, 4), key(MAMBA, "A-body"): (errors,) * 3})
    report = summarize(*_grid(runs, n=400))
    assert RULES["tie_pp"] == 0.25
    assert report["shortlist"] == [BASELINE, winner]


@pytest.mark.parametrize(
    ("field", "bad"),
    [
        ("peak_bytes", False),
        ("cpu_seconds", float("nan")),
        ("wall_seconds", -1.0),
        ("validation_predictions", [0] * 99),
        ("val_accuracy", 0.5),
    ],
)
def test_invalid_costs_and_predictions_block_selection(field: str, bad: object) -> None:
    truth, runs, masks, matched = _grid({})
    runs[IMAGE][43][field] = bad
    with pytest.raises(ValueError):
        summarize(truth, runs, masks, matched)


def test_unsupported_layout_and_incomplete_grid_block_selection() -> None:
    truth, runs, masks, matched = _grid({})
    with pytest.raises(ValueError, match="intersection"):
        summarize(truth, runs, masks, [False] + matched[1:])
    for row in runs[BODY].values():
        row["width"] = 126
    with pytest.raises(ValueError, match="dimensions"):
        summarize(truth, runs, masks, matched)
    del runs[BODY][43]
    with pytest.raises(ValueError, match="seed"):
        summarize(truth, runs, masks, matched)
    del runs[BODY]
    with pytest.raises(ValueError, match="grid"):
        summarize(truth, runs, masks, matched)
