"""Score the full #100 factorial grid. Pair predictions by original clip and seed."""

from statistics import stdev
from typing import Any

from signlab_worker.landmark_study.metrics import (
    RULES as LANDMARK_RULES,
)
from signlab_worker.landmark_study.metrics import (
    SEEDS,
    Predictions,
    Record,
    _duration,
    _pair,
    _scores,
    _support,
    _unpack,
)
from signlab_worker.training.inputs import LABELS

from .fit import FAMILIES, expected_parameters

PLANS = ("A", "A-image", "A-body")


def key(family: str, plan: str) -> str:
    return f"{family}__{plan}"


BASELINE = key("dense-459-v1", "A")
CELLS = {key(f, p): (f, p) for f in FAMILIES for p in PLANS}
# Compare each axis in its published order. Four additional diagonal contrasts
# against the fallback are for nomination, not for attributing a change to one axis.
REFERENCES = {
    name: [
        ref
        for ref, (f, p) in CELLS.items()
        if name != ref
        and (
            ref == BASELINE
            or (plan == p and FAMILIES.index(f) < FAMILIES.index(family))
            or (family == f and PLANS.index(p) < PLANS.index(plan))
        )
    ]
    for name, (family, plan) in CELLS.items()
}
RULES: dict[str, Any] = {
    **LANDMARK_RULES,
    "version": "cross-selection/1",
    "reference": BASELINE,
    "references": REFERENCES,
    "shortlist_limit": 2,
    "stream_count": {"A": 1, "A-image": 1, "A-body": 2},
    "tie_order": ["stream_count", "parameters", "median_ms", "cell"],
    "rank_order": ["correct_desc", "cell"],
    "incomplete": "refuse",
}


def _measure(truth: list[int], indices: list[int], predictions: Predictions) -> Record:
    score = _scores(truth, indices, predictions)
    for row in score["seeds"]:
        guesses = predictions[row["seed"]]
        matrix = [[0] * len(LABELS) for _ in LABELS]
        missing = [0] * len(LABELS)
        for i in indices:
            guess = guesses[i]
            if guess is None:
                missing[truth[i]] += 1
            else:
                matrix[truth[i]][guess] += 1
        row.update(
            confusion=matrix,
            misses_by_sign=missing,
            recall=[matrix[i][i] / n for i, n in enumerate(score["by_sign"])],
        )
    score["recall_sd"] = [
        stdev(row["recall"][i] for row in score["seeds"]) for i in range(len(LABELS))
    ]
    return score


def _costs(cost: Record, runs: dict[int, Record]) -> None:
    for row in cost["seeds"]:
        run = runs[row["seed"]]
        peak = run.get("peak_bytes")
        if (
            type(peak) is not int
            or peak <= 0
            or not _duration(run.get("cpu_seconds"))
            or not _duration(run.get("wall_seconds"))
        ):
            raise ValueError("Missing or invalid resource measurements")
        row.update(
            peak_bytes=peak, cpu_seconds=run["cpu_seconds"], wall_seconds=run["wall_seconds"]
        )
    cost["peak_bytes"] = max(row["peak_bytes"] for row in cost["seeds"])
    for metric in ("cpu_seconds", "wall_seconds"):
        cost[metric] = sum(row[metric] for row in cost["seeds"])


def _shortlist(cells: dict[str, Record], pairs: dict[str, Record]) -> list[str]:
    # Compare integer outcomes before rounding the displayed percentage points.
    matched_count = cells[BASELINE]["matched"]["count"] * len(SEEDS)
    full_count = cells[BASELINE]["full"]["count"] * len(SEEDS)
    candidates = []
    for name, group in pairs.items():
        matched, full = group[BASELINE]["matched"], group[BASELINE]["full"]
        cells[name]["eligible"] = (
            matched["recall_guard"]
            and full["recall_guard"]
            and matched["wins"] >= RULES["min_matched_seed_wins"]
            and (matched["gains"] - matched["losses"]) * 100
            >= RULES["min_matched_gain_pp"] * matched_count
            and (full["gains"] - full["losses"]) * 100 >= RULES["min_full_gain_pp"] * full_count
        )
        if cells[name]["eligible"]:
            candidates.append(name)
    if not candidates:
        return [BASELINE]
    best = max(cells[name]["matched"]["correct"] for name in candidates)
    tied = [
        name
        for name in candidates
        if (best - cells[name]["matched"]["correct"]) * 100 <= RULES["tie_pp"] * matched_count
    ]
    nominee = min(
        tied,
        key=lambda name: (
            RULES["stream_count"][cells[name]["plan"]],
            cells[name]["compute"]["parameters"],
            cells[name]["compute"]["median_ms"],
            name,
        ),
    )
    return [BASELINE, nominee]


def summarize(
    truth: list[int],
    runs: dict[str, dict[int, Record]],
    eligible: dict[str, list[bool]],
    matched: list[bool],
) -> Record:
    """Return aggregate evidence only. Every plan must score the same matched rows."""
    if runs.keys() != CELLS.keys() or set(eligible) != set(PLANS):
        raise ValueError("Incomplete or unexpected comparison grid")
    if any(type(y) is not int for y in truth) or set(truth) != set(range(len(LABELS))):
        raise ValueError("Expected all five validation classes")
    for mask in [matched, *eligible.values()]:
        if len(mask) != len(truth) or any(type(v) is not bool for v in mask):
            raise ValueError("Invalid validation mask")
    if not all(eligible["A"]) or matched != [
        all(eligible[p][i] for p in PLANS) for i in range(len(truth))
    ]:
        raise ValueError("Expected complete A and the exact intersection of all three plans")
    cohorts = {
        "matched": [i for i, ok in enumerate(matched) if ok],
        "full": list(range(len(truth))),
    }
    predictions: dict[str, Predictions] = {}
    cells: dict[str, Record] = {}
    counts = [truth.count(i) for i in range(len(LABELS))]
    for name, (family, plan) in CELLS.items():
        mask = eligible[plan]
        predictions[name], cost = _unpack(mask, runs[name])
        width = 126 if plan == "A" else 131
        if cost["width"] != width or cost["parameters"] != expected_parameters(family, width):
            raise ValueError("Architecture or plan does not match recorded dimensions")
        _costs(cost, runs[name])
        cell: Record = {
            "family": family,
            "plan": plan,
            "eligible": False,
            "compute": cost,
            "coverage": {
                "count": len(truth),
                "available": sum(mask),
                "by_sign": counts,
                "available_by_sign": _support(truth, mask),
            },
        }
        for cohort, indices in cohorts.items():
            cell[cohort] = _measure(truth, indices, predictions[name])
        for row in cell["matched"]["seeds"]:
            score = runs[name][row["seed"]]["val_accuracy"]
            if type(score) not in (int, float) or score != row["accuracy"]:
                raise ValueError("Checkpoint accuracy differs from matched validation")
        cells[name] = cell
    pairs = {
        name: {
            ref: {
                cohort: _pair(
                    truth,
                    indices,
                    predictions[ref],
                    predictions[name],
                    cells[ref][cohort],
                    cells[name][cohort],
                )
                for cohort, indices in cohorts.items()
            }
            for ref in refs
        }
        for name, refs in REFERENCES.items()
        if refs
    }
    rankings = {
        cohort: {
            plan: sorted(
                (key(family, plan) for family in FAMILIES),
                key=lambda name: (-cells[name][cohort]["correct"], name),
            )
            for plan in PLANS
        }
        for cohort in cohorts
    }
    return {
        "labels": list(LABELS),
        "cells": cells,
        "pairs": pairs,
        "rankings": rankings,
        "shortlist": _shortlist(cells, pairs),
    }
