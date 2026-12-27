"""Aggregate paired validation outcomes without exporting labels or sample identities."""

import math
from statistics import fmean, stdev
from typing import Any

from .inputs import LABELS

SEEDS = (42, 43, 44)
RULE = (
    "Compare each architecture separately across all three matched seeds. "
    "Require a positive mean change in validation accuracy, no seed with a loss, "
    "and no decrease in mean recall for any sign. Require complete independent "
    "development replay for every seed with at least as many improvements as "
    "regressions against each baseline, no additional misses, extras, rest or "
    "movement activations. Nominate the preselected first seed for local testing only. "
    "Synthetic, incomplete and validation-only results cannot nominate a checkpoint."
)


def classification(truth: list[int], guesses: list[int], times: list[float]) -> dict[str, Any]:
    """Rows are true classes, columns are predictions, both in the frozen label order."""
    if any(type(y) is not int or not 0 <= y < len(LABELS) for y in truth):
        raise ValueError("Unexpected class index")
    matrix = [[0] * len(LABELS) for _ in LABELS]
    for label, guess, elapsed in zip(truth, guesses, times, strict=True):
        if type(guess) is not int or not 0 <= guess < len(LABELS):
            raise ValueError("Unexpected class index")
        if not math.isfinite(elapsed) or elapsed < 0:
            raise ValueError("Invalid validation latency")
        matrix[label][guess] += 1
    if not all(map(sum, matrix)):
        raise ValueError("Missing validation sign")
    correct = sum(row[i] for i, row in enumerate(matrix))
    accuracy = correct / len(truth)
    return {
        "count": len(truth),
        "correct": correct,
        "accuracy": accuracy,
        "recall": {LABELS[i]: row[i] / sum(row) for i, row in enumerate(matrix)},
        "confusion": matrix,
        "inference_p95_ms": sorted(times)[math.ceil(0.95 * len(times)) - 1],
    }


def validation(truth: list[int], checkpoint: dict[str, Any]) -> dict[str, Any]:
    result = classification(
        truth, checkpoint["validation_predictions"], checkpoint["validation_inference_ms"]
    )
    if not math.isclose(result["accuracy"], checkpoint["val_accuracy"], abs_tol=1e-6):
        raise ValueError("Inconsistent validation result")
    return {**result, "training_ms": checkpoint["training_ms"], "best_epoch": checkpoint["epoch"]}


def changes(truth: list[int], v1: list[int], v2: list[int]) -> dict[str, int]:
    counts = {"improved": 0, "regressed": 0, "unchanged": 0}
    for label, prior, current in zip(truth, v1, v2, strict=True):
        change = int(current == label) - int(prior == label)
        counts[{1: "improved", -1: "regressed", 0: "unchanged"}[change]] += 1
    return counts


def _distribution(values: list[float]) -> dict[str, float | None]:
    return {
        "mean": fmean(values),
        "sample_sd": stdev(values) if len(values) > 1 else None,
    }


def _preserves_replay(result: dict[str, Any]) -> bool:
    if not result.get("complete"):
        return False
    for baseline in ("original", "v1"):
        delta = result[f"v2_vs_{baseline}"]
        if delta["improved"] < delta["regressed"]:
            return False
        for key in ("missed", "extra", "idle", "movement"):
            if result["v2"][key] > result[baseline][key]:
                return False
    return True


def summarize(pairs: list[dict[str, Any]], *, synthetic: bool) -> dict[str, Any]:
    """Never discard a failed run to select a convenient subset of seeds."""
    valid = [p for p in pairs if p["status"] == "succeeded"]
    result: dict[str, Any] = {
        "seeds": pairs,
        "paired_count": len(valid),
        "failed_pairs": len(pairs) - len(valid),
        "candidate_seed": None,
    }
    if not valid:
        return result | {"decision": "incomplete"}
    deltas = [p["v2"]["accuracy"] - p["v1"]["accuracy"] for p in valid]
    result["accuracy_change"] = _distribution(deltas)
    for plan in ("v1", "v2"):
        ratings = [p[plan] for p in valid]
        result[plan] = {
            key: _distribution([r[key] for r in ratings])
            for key in ("accuracy", "training_ms", "inference_p95_ms")
        }
        result[plan]["recall"] = {
            label: _distribution([r["recall"][label] for r in ratings]) for label in LABELS
        }
        result[plan]["confusion"] = [
            [_distribution([r["confusion"][i][j] for r in ratings]) for j in range(len(LABELS))]
            for i in range(len(LABELS))
        ]
    if tuple(p["seed"] for p in valid) != SEEDS:
        decision = "incomplete"
    elif synthetic:
        decision = "synthetic-only"
    elif (
        min(deltas) < 0
        or fmean(deltas) <= 0
        or any(
            result["v2"]["recall"][label]["mean"] < result["v1"]["recall"][label]["mean"]
            for label in LABELS
        )
    ):
        decision = "no-consistent-validation-gain"
    elif not all(_preserves_replay(p.get("replay", {})) for p in valid):
        decision = "replay-missing-incomplete-or-regressed"
    else:
        decision = "consider-local-browser-test"
        result["candidate_seed"] = SEEDS[0]
    return result | {"decision": decision}
