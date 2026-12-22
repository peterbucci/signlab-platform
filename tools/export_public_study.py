"""Derive the static #100 comparison from one reviewed aggregate, never from run files."""

import argparse
import hashlib
import json
import math
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "apps/studio/resources/grid.json"
OUTPUT = ROOT / "apps/demo/resources/public-study-v1.json"
# Any edit, even an extra key in a discarded subtree, requires another data review.
SOURCE_SHA256 = "7a6c4b7b80adf33c4af15a78f2f25bcc5405f22b0fbe91226cd98c1795d5e596"
MODELS = {
    "dense-459-v1": "Dense + Attention",
    "mamba-v1": "Mamba",
    "cnn-transformer-v1": "CNN + Transformer",
}
INPUTS = {"A": "Hand only", "A-image": "Image path", "A-body": "Shoulder path"}
SEEDS = [42, 43, 44]
LABELS = ["hello", "no", "please", "thank you", "yes"]
SUPPORT = {"matched": [139, 143, 146, 132, 133], "full": [139, 143, 146, 132, 134]}


def require(condition: bool) -> None:
    if not condition:
        raise ValueError("Incompatible study aggregate")


def integer(value: Any, minimum: int, maximum: int) -> int:
    require(type(value) is int and minimum <= value <= maximum)
    return int(value)


def score(result: dict[str, Any], cohort: str, shoulders: bool) -> dict[str, Any]:
    clips = sum(SUPPORT[cohort])
    require(result["count"] == clips and result["by_sign"] == SUPPORT[cohort])
    require([run["seed"] for run in result["seeds"]] == SEEDS)
    misses = int(cohort == "full" and shoulders)
    correct = []
    for run in result["seeds"]:
        require(run["misses_by_sign"] == [0, 0, 0, 0, misses])
        correct.append(integer(run["correct"], 0, clips - misses))
    require(sum(correct) == result["correct"] and result["misses"] == misses * len(SEEDS))
    return {"correct": correct, "missing": misses * len(SEEDS)}


def project(grid: dict[str, Any]) -> dict[str, Any]:
    require(grid["format"] == "signlab-cross-validation/1")
    require(grid["scope"] == "development-only" and grid["matched_train"] == 2475)
    require(grid["labels"] == LABELS)
    ids = [f"{model}__{plan}" for model in MODELS for plan in INPUTS]
    require(set(grid["cells"]) == set(ids))
    rows = []
    for key in ids:
        cell = grid["cells"][key]
        model, plan = key.split("__")
        require(cell["family"] == model and cell["plan"] == plan)
        cost = cell["compute"]
        median, p95 = cost["median_ms"], cost["p95_ms"]
        require(all(type(v) in (int, float) and math.isfinite(v) for v in (median, p95)))
        require(0 < median <= p95 < 1000)
        rows.append({
            "model": MODELS[model],
            "input": INPUTS[plan],
            "matched": score(cell["matched"], "matched", plan == "A-body"),
            "full": score(cell["full"], "full", plan == "A-body"),
            "parameters": integer(cost["parameters"], 1, 100_000),
            "checkpointBytes": integer(cost["size_bytes"], 1, 1_000_000),
            "medianMs": round(median, 2),
            "p95Ms": round(p95, 2),
        })
    return {
        "version": "signlab-public-study/1",
        "study": 100,
        "scope": "development-only",
        "trainingClips": 2475,
        "labels": LABELS,
        "clipsByLabel": SUPPORT,
        "seeds": SEEDS,
        "rows": rows,
    }


def export(source: bytes) -> bytes:
    if hashlib.sha256(source).hexdigest() != SOURCE_SHA256:
        raise ValueError("Unreviewed source. Refusing public export.")
    return (json.dumps(project(json.loads(source)), indent=2, allow_nan=False) + "\n").encode()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="Regenerate the reviewed public JSON")
    args = parser.parse_args()
    data = export(SOURCE.read_bytes())
    if args.write:
        OUTPUT.write_bytes(data)
    if OUTPUT.read_bytes() != data:
        raise SystemExit("Public study v1 differs from the reviewed projection.")
    print("Verified public study v1", hashlib.sha256(data).hexdigest())


if __name__ == "__main__":
    main()
