"""Compare a fixed split on common clips and on all clips, including missing streams."""

import math
from statistics import median, stdev
from typing import Any

from signlab_worker.training.inputs import LABELS

SEEDS = (42, 43, 44)
# A is also the promotion reference, even for a pair that isolates a smaller change.
REFERENCES = {
    "A": (),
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
PLAN_NAMES = tuple(REFERENCES)
RULES: dict[str, Any] = {
    "version": "landmark-selection/1",
    "reference": "A",
    "seeds": list(SEEDS),
    "references": {name: list(refs) for name, refs in REFERENCES.items()},
    "min_matched_gain_pp": 1,
    "min_matched_seed_wins": 2,
    "min_full_gain_pp": 0,
    "max_recall_loss_pp": 2,
    "tie_pp": 0.25,
    "tie_order": ["width", "median_ms", "plan"],
    "missing_stream": "miss",
}

Record = dict[str, Any]
Predictions = dict[int, list[int | None]]


def _support(truth: list[int], mask: list[bool]) -> list[int]:
    return [
        sum(use and y == i for y, use in zip(truth, mask, strict=True)) for i in range(len(LABELS))
    ]


def _duration(value: Any) -> bool:
    return type(value) in (float, int) and math.isfinite(value) and value >= 0


def _unpack(available: list[bool], runs: dict[int, Record]) -> tuple[Predictions, Record]:
    """Restore validation order before pairing. A missing observation is never a class."""
    if set(runs) != set(SEEDS) or any(type(seed) is not int for seed in runs):
        raise ValueError("Incomplete seed grid")
    width, parameters = runs[SEEDS[0]]["width"], runs[SEEDS[0]]["parameters"]
    latencies: list[float] = []
    predictions: Predictions = {}
    costs = []
    for seed in SEEDS:
        run = runs[seed]
        guesses, times = run["validation_predictions"], run["validation_inference_ms"]
        if (
            not isinstance(guesses, list)
            or len(guesses) != sum(available)
            or not guesses
            or any(type(g) is not int or not 0 <= g < len(LABELS) for g in guesses)
        ):
            raise ValueError("Expected one class per available validation clip")
        values = iter(guesses)
        predictions[seed] = [next(values) if present else None for present in available]
        if type(run["seed"]) is not int or run["seed"] != seed:
            raise ValueError("Unexpected checkpoint seed")
        if (
            any(
                type(run[k]) is not int or run[k] <= 0
                for k in ("width", "parameters", "size_bytes", "epoch")
            )
            or (run["width"], run["parameters"]) != (width, parameters)
            or run["epoch"] > len(run["history"])
            or not _duration(run["training_ms"])
            or not isinstance(times, list)
            or len(times) != len(guesses)
            or not all(map(_duration, times))
        ):
            raise ValueError("Invalid or inconsistent model cost")
        latencies.extend(times)
        costs.append(
            {
                "seed": seed,
                "epochs": len(run["history"]),
                "best_epoch": run["epoch"],
                "size_bytes": run["size_bytes"],
                "training_ms": run["training_ms"],
            }
        )
    return predictions, {
        "width": width,
        "parameters": parameters,
        "training_ms": sum(c["training_ms"] for c in costs),
        "size_bytes": max(c["size_bytes"] for c in costs),
        "median_ms": median(latencies),
        "p95_ms": sorted(latencies)[math.ceil(0.95 * len(latencies)) - 1],
        "seeds": costs,
    }


def _scores(truth: list[int], indices: list[int], predictions: Predictions) -> Record:
    matrix = [[0] * len(LABELS) for _ in LABELS]
    misses = [0] * len(LABELS)
    by_sign = [0] * len(LABELS)
    for i in indices:
        by_sign[truth[i]] += 1
    if not all(by_sign):
        raise ValueError("Every sign needs a matched validation clip")
    rows = []
    for seed, guesses in predictions.items():
        correct = 0
        for i in indices:
            y, guess = truth[i], guesses[i]
            if guess is None:
                misses[y] += 1
            else:
                matrix[y][guess] += 1
                correct += y == guess
        rows.append({"seed": seed, "correct": correct, "accuracy": correct / len(indices)})
    total = sum(row["correct"] for row in rows)
    return {
        "count": len(indices),
        "by_sign": by_sign,
        "correct": total,
        "misses": sum(misses),
        "misses_by_sign": misses,
        "accuracy": total / (len(indices) * len(SEEDS)),
        "accuracy_sd": stdev(row["accuracy"] for row in rows),
        "recall": [matrix[i][i] / (n * len(SEEDS)) for i, n in enumerate(by_sign)],
        "confusion": matrix,
        "seeds": rows,
    }


def _pair(
    truth: list[int],
    indices: list[int],
    previous: Predictions,
    current: Predictions,
    reference: Record,
    candidate: Record,
) -> Record:
    gains, losses = [0] * len(LABELS), [0] * len(LABELS)
    rows = []
    for seed in SEEDS:
        won = lost = 0
        for i in indices:
            y = truth[i]
            before, after = previous[seed][i] == y, current[seed][i] == y
            if after and not before:
                won += 1
                gains[y] += 1
            if before and not after:
                lost += 1
                losses[y] += 1
        rows.append(
            {"seed": seed, "gains": won, "losses": lost, "delta": (won - lost) / len(indices)}
        )
    support = [n * len(SEEDS) for n in reference["by_sign"]]
    return {
        "gains": sum(gains),
        "losses": sum(losses),
        "gains_by_sign": gains,
        "losses_by_sign": losses,
        "delta": (sum(gains) - sum(losses)) / sum(support),
        "delta_sd": stdev(row["delta"] for row in rows),
        "wins": sum(row["gains"] > row["losses"] for row in rows),
        "recall_delta": [(gains[i] - losses[i]) / n for i, n in enumerate(support)],
        "recall_guard": all(
            100 * (losses[i] - gains[i]) <= RULES["max_recall_loss_pp"] * n
            for i, n in enumerate(support)
        ),
        "confusion_delta": [
            [a - b for a, b in zip(new, old, strict=True)]
            for new, old in zip(candidate["confusion"], reference["confusion"], strict=True)
        ],
        "misses_delta_by_sign": [
            a - b
            for a, b in zip(candidate["misses_by_sign"], reference["misses_by_sign"], strict=True)
        ],
        "seeds": rows,
    }


def _shortlist(plans: dict[str, Record], pairs: dict[str, Record]) -> list[str]:
    # Apply inclusive percentage point thresholds to counts, avoiding floating point ties.
    matched_count = plans["A"]["matched"]["count"] * len(SEEDS)
    full_count = plans["A"]["full"]["count"] * len(SEEDS)
    eligible = []
    for name, group in pairs.items():
        matched, full = group["A"]["matched"], group["A"]["full"]
        plans[name]["eligible"] = (
            matched["recall_guard"]
            and full["recall_guard"]
            and matched["wins"] >= RULES["min_matched_seed_wins"]
            and (matched["gains"] - matched["losses"]) * 100
            >= RULES["min_matched_gain_pp"] * matched_count
            and (full["gains"] - full["losses"]) * 100 >= RULES["min_full_gain_pp"] * full_count
        )
        if plans[name]["eligible"]:
            eligible.append(name)
    if not eligible:
        return ["A"]
    best = max(plans[name]["matched"]["correct"] for name in eligible)
    tied = [
        name
        for name in eligible
        if (best - plans[name]["matched"]["correct"]) * 100 <= RULES["tie_pp"] * matched_count
    ]
    return [
        "A",
        min(
            tied,
            key=lambda name: (
                plans[name]["compute"]["width"],
                plans[name]["compute"]["median_ms"],
                name,
            ),
        ),
    ]


def summarize(
    truth: list[int],
    runs: dict[str, dict[int, Record]],
    eligible: dict[str, list[bool]],
    matched: list[bool],
) -> Record:
    """Retain coverage for unfitted plans. Counts of outcomes pool the three matched seeds."""
    if any(type(y) is not int for y in truth) or set(truth) != set(range(len(LABELS))):
        raise ValueError("Expected the five validation classes")
    if "A" not in runs or not runs.keys() <= eligible.keys() <= REFERENCES.keys():
        raise ValueError("Unexpected plans or missing A reference")
    for mask in [matched, *eligible.values()]:
        if len(mask) != len(truth) or any(type(v) is not bool for v in mask):
            raise ValueError("Invalid validation mask")
    if matched != [all(eligible[name][i] for name in runs) for i in range(len(truth))]:
        raise ValueError("Matched mask must be the exact intersection of fitted plans")
    cohorts = {
        "full": list(range(len(truth))),
        "matched": [i for i, ok in enumerate(matched) if ok],
    }
    predictions: dict[str, Predictions] = {}
    plans: dict[str, Record] = {}
    counts = [truth.count(i) for i in range(len(LABELS))]
    for name, available in eligible.items():
        plans[name] = {
            "coverage": {
                "count": len(truth),
                "available": sum(available),
                "by_sign": counts,
                "available_by_sign": _support(truth, available),
            }
        }
        if name not in runs:
            continue
        predictions[name], plans[name]["compute"] = _unpack(available, runs[name])
        for cohort, indices in cohorts.items():
            plans[name][cohort] = _scores(truth, indices, predictions[name])
        # The checkpoint was selected on shared clips. The reporter also scores all
        # extra validation rows each plan supports, without revisiting that choice.
        for row in plans[name]["matched"]["seeds"]:
            score = runs[name][row["seed"]]["val_accuracy"]
            if type(score) not in (int, float) or score != row["accuracy"]:
                raise ValueError("Checkpoint accuracy differs from matched validation")

    pairs: dict[str, Record] = {}
    for name in PLAN_NAMES[1:]:
        if name not in runs:
            continue
        pairs[name] = {
            ref: {
                cohort: _pair(
                    truth,
                    indices,
                    predictions[ref],
                    predictions[name],
                    plans[ref][cohort],
                    plans[name][cohort],
                )
                for cohort, indices in cohorts.items()
            }
            for ref in REFERENCES[name]
            if ref in runs
        }
    return {
        "labels": list(LABELS),
        "plans": plans,
        "pairs": pairs,
        "shortlist": _shortlist(plans, pairs),
    }
