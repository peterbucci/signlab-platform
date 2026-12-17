"""Matched-seed validation only. No historical checkpoints or replay outcomes enter selection."""

import math
from statistics import stdev
from typing import Any

BASELINE = "dense-459-v1"
SEEDS = (42, 43, 44)
RULES: dict[str, Any] = {
    "version": "validation-selection/1",
    "baseline": BASELINE,
    "seeds": list(SEEDS),
    "metric": "mean-validation-accuracy",
    "min_gain_pp": 1,
    "max_recall_loss_pp": 2,
    "min_seed_wins": 2,
    "tie_pp": 0.25,
    "tie_order": ["parameters", "median_latency_ms", "family"],
    "shortlist_limit": 3,
    "shortlist_max_loss_pp": 1,
    "shortlist_order": ["reference", "accuracy_desc", "parameters", "median_latency_ms", "family"],
    "incomplete": "refuse",
}


def _measure(
    truth: list[int],
    guesses: dict[int, list[int]],
    baseline: dict[int, list[int]],
    classes: int,
) -> dict[str, Any]:
    from signlab_worker.training.paired_metrics import changes

    matrix = [[0] * classes for _ in range(classes)]
    rows = []
    for seed in SEEDS:
        predicted = guesses[seed]
        if not isinstance(predicted, list) or len(predicted) != len(truth):
            raise ValueError("Expected a prediction for every validation example")
        correct = 0
        for label, guess in zip(truth, predicted, strict=True):
            if type(guess) is not int or not 0 <= guess < classes:
                raise ValueError("Invalid predicted class")
            matrix[label][guess] += 1
            correct += guess == label
        paired = changes(truth, baseline[seed], predicted)
        gains, losses = paired["improved"], paired["regressed"]
        rows.append(
            {
                "seed": seed,
                "accuracy": correct / len(truth),
                "delta": (gains - losses) / len(truth),
                "gains": gains,
                "losses": losses,
            }
        )
    count = len(truth) * len(SEEDS)
    total = sum(row[i] for i, row in enumerate(matrix))
    return {
        "correct": total,
        "accuracy": total / count,
        "accuracy_sd": stdev(row["accuracy"] for row in rows),
        "delta": sum(row["gains"] - row["losses"] for row in rows) / count,
        "delta_sd": stdev(row["delta"] for row in rows),
        "wins": sum(row["gains"] > row["losses"] for row in rows),
        "recall": [row[i] / sum(row) for i, row in enumerate(matrix)],
        "confusion": matrix,
        "seeds": rows,
    }


def summarize(
    truth: list[int],
    predictions: dict[str, dict[int, list[int]]],
    parameters: dict[str, int],
    latency_ms: dict[str, float],
) -> dict[str, Any]:
    """Return aggregate fractions, summed truth-by-prediction counts and the frozen decision."""
    from signlab_worker.training.inputs import LABELS
    from signlab_worker.training.registry import FAMILIES

    if any(data.keys() != FAMILIES.keys() for data in (predictions, parameters, latency_ms)):
        raise ValueError("Expected exactly the registered families")
    if any(type(y) is not int for y in truth) or set(truth) != set(range(len(LABELS))):
        raise ValueError("Expected all five validation classes")
    for family, runs in predictions.items():
        if set(runs) != set(SEEDS) or any(type(seed) is not int for seed in runs):
            raise ValueError("Expected all three matched seeds")
        size, latency = parameters[family], latency_ms[family]
        if type(size) is not int or size <= 0:
            raise ValueError("Invalid parameter count")
        if type(latency) not in (int, float) or not math.isfinite(latency) or latency < 0:
            raise ValueError("Invalid median inference latency")

    # Validate Dense before using its predictions as the matched reference.
    families = {
        key: _measure(truth, predictions[key], predictions[BASELINE], len(LABELS))
        for key in [BASELINE, *sorted(FAMILIES.keys() - {BASELINE})]
    }
    # Each seed sees exactly the same labels. Compare counts to keep inclusive thresholds
    # exact, even where subtracting two floating-point accuracies would miss a boundary.
    count = len(truth) * len(SEEDS)
    dense = families[BASELINE]
    correct = {key: result["correct"] for key, result in families.items()}
    for key, result in families.items():
        result["recall_guard"] = all(
            100 * (row[i] - result["confusion"][i][i]) <= RULES["max_recall_loss_pp"] * sum(row)
            for i, row in enumerate(dense["confusion"])
        )
        result["eligible"] = (
            result["recall_guard"]
            and result["wins"] >= RULES["min_seed_wins"]
            and 100 * (correct[key] - correct[BASELINE]) >= RULES["min_gain_pp"] * count
        )

    def tie_order(key: str) -> tuple[int, float, str]:
        return parameters[key], latency_ms[key], key

    reference = BASELINE
    eligible = [key for key, result in families.items() if result["eligible"]]
    if eligible:
        best = max(correct[key] for key in eligible)
        tied = [key for key in eligible if 100 * (best - correct[key]) <= RULES["tie_pp"] * count]
        reference = min(tied, key=tie_order)

    peers = [
        key
        for key, result in families.items()
        if key != reference
        and result["recall_guard"]
        and 100 * (correct[reference] - correct[key]) <= RULES["shortlist_max_loss_pp"] * count
    ]
    peers.sort(key=lambda key: (-correct[key], *tie_order(key)))
    shortlist = [reference, *peers[: RULES["shortlist_limit"] - 1]]
    return {"reference": reference, "shortlist": shortlist, "families": families}
