"""Synthetic, matched examples for the validation-only architecture decision."""

import json
from math import sqrt

import pytest

from signlab_worker.comparison.metrics import BASELINE, SEEDS, summarize
from signlab_worker.training.registry import FAMILIES

TCN, LSTM, GRU = "tcn-439-v1", "lstm-417-v1", "gru-v1"


def _grid(
    count: int, mistakes: int
) -> tuple[list[int], dict[str, dict[int, list[int]]], dict[str, int], dict[str, float]]:
    truth = [i % 5 for i in range(count)]
    predictions = {family: {seed: _wrong(truth, mistakes) for seed in SEEDS} for family in FAMILIES}
    return truth, predictions, dict.fromkeys(FAMILIES, 500), dict.fromkeys(FAMILIES, 1.0)


def _wrong(truth: list[int], count: int) -> list[int]:
    return [(label + 1) % 5 for label in truth[:count]] + truth[count:]


def test_prediction_pairs_and_sample_spread_are_aggregates() -> None:
    truth, predictions, sizes, latency = _grid(5, 1)
    predictions[GRU] = {42: truth, 43: [0, 2, 2, 3, 4], 44: _wrong(truth, 2)}
    result = summarize(truth, predictions, sizes, latency)
    assert result["reference"] == BASELINE
    assert result["shortlist"][0] == BASELINE
    family = result["families"][GRU]
    assert family["accuracy"] == 0.8 and family["delta"] == 0
    assert family["accuracy_sd"] == pytest.approx(0.2)
    assert family["delta_sd"] == pytest.approx(0.2)
    assert family["recall"] == [2 / 3, 1 / 3, 1, 1, 1]
    assert family["confusion"][0] == [2, 1, 0, 0, 0]
    assert family["confusion"][1] == [0, 1, 2, 0, 0]
    assert [s["seed"] for s in family["seeds"]] == list(SEEDS)
    assert [(s["gains"], s["losses"]) for s in family["seeds"]] == [(1, 0), (1, 1), (0, 1)]
    assert "predictions" not in json.dumps(result, allow_nan=False)


def test_one_point_and_two_seed_gates_are_both_required() -> None:
    truth, predictions, sizes, latency = _grid(100, 8)
    predictions[GRU][42] = _wrong(truth, 3)  # Largest mean gain but only one win.
    predictions[LSTM] = {seed: _wrong(truth, n) for seed, n in zip(SEEDS, (7, 7, 8), strict=True)}
    result = summarize(truth, predictions, sizes, latency)
    assert result["reference"] == BASELINE
    assert result["shortlist"] == [BASELINE, GRU, LSTM]
    assert result["families"][GRU]["delta_sd"] == pytest.approx(0.05 / sqrt(3))
    predictions[TCN] = {seed: _wrong(truth, n) for seed, n in zip(SEEDS, (6, 7, 8), strict=True)}
    result = summarize(truth, predictions, sizes, latency)
    assert result["reference"] == TCN
    assert result["families"][TCN]["eligible"]
    assert result["families"][TCN]["wins"] == 2


def test_per_sign_limit_applies_to_reference_and_shortlist() -> None:
    truth, predictions, sizes, latency = _grid(250, 0)
    for seed in SEEDS:
        for i in range(0, 30, 5):
            predictions[BASELINE][seed][i] = 1
        for family in FAMILIES.keys() - {BASELINE}:
            predictions[family][seed][1] = 2  # One of 50, exactly two points down.
            if family != GRU:
                predictions[family][seed][6] = 2
    result = summarize(truth, predictions, sizes, latency)
    assert result["families"][GRU]["recall_guard"]
    assert not result["families"][TCN]["recall_guard"]
    assert result["shortlist"] == [GRU]  # Dense is more than one point behind.


def test_tie_band_is_relative_to_best_then_size_latency_name() -> None:
    truth, predictions, sizes, latency = _grid(400, 20)
    for family, mistakes in ((TCN, 14), (LSTM, 15), (GRU, 16)):
        predictions[family] = {seed: _wrong(truth, mistakes) for seed in SEEDS}
    sizes[GRU] = 1  # Outside the quarter-point band even though close to LSTM.
    assert summarize(truth, predictions, sizes, latency)["shortlist"] == [LSTM, TCN, GRU]
    latency[TCN] = 0.5
    assert summarize(truth, predictions, sizes, latency)["reference"] == TCN
    sizes[LSTM] = 499
    assert summarize(truth, predictions, sizes, latency)["reference"] == LSTM


def test_shortlist_includes_boundary_without_requiring_replacement_gain() -> None:
    truth, predictions, sizes, latency = _grid(500, 0)
    for family in FAMILIES.keys() - {BASELINE}:
        predictions[family] = {seed: _wrong(truth, 5 if family == GRU else 6) for seed in SEEDS}
    result = summarize(truth, predictions, sizes, latency)
    assert result["shortlist"] == [BASELINE, GRU]


def test_incomplete_grid_or_unsupported_family_refuses_selection() -> None:
    truth, predictions, sizes, latency = _grid(5, 0)
    predictions[GRU][45] = predictions[GRU].pop(44)
    with pytest.raises(ValueError, match="seeds"):
        summarize(truth, predictions, sizes, latency)
    predictions["unknown"] = predictions.pop(GRU)
    with pytest.raises(ValueError, match="families"):
        summarize(truth, predictions, sizes, latency)
    del predictions["unknown"]
    with pytest.raises(ValueError, match="families"):
        summarize(truth, predictions, sizes, latency)


@pytest.mark.parametrize("bad", [[0, 1, 2, 3], [False, 1, 2, 3, 4], [0, 1, 2, 3, -1], [5] * 5])
def test_invalid_class_or_mismatched_prediction_length(bad: list[int]) -> None:
    truth, predictions, sizes, latency = _grid(5, 0)
    with pytest.raises(ValueError):
        summarize(bad, predictions, sizes, latency)
    predictions[BASELINE][43] = bad
    with pytest.raises(ValueError):
        summarize(truth, predictions, sizes, latency)


@pytest.mark.parametrize("invalid", [float("nan"), float("inf"), -0.5, True])
def test_invalid_tiebreakers_refuse_selection(invalid: float) -> None:
    truth, predictions, sizes, latency = _grid(5, 0)
    with pytest.raises(ValueError):
        summarize(truth, predictions, sizes, latency | {LSTM: invalid})
    with pytest.raises(ValueError):
        summarize(truth, predictions, sizes | {TCN: 0}, latency)
    del latency[TCN]
    with pytest.raises(ValueError):
        summarize(truth, predictions, sizes, latency)
