"""Rebuild Studio's three aggregate reports from the frozen #99 study. Python 3.10+."""

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any

OUTPUT = Path(__file__).resolve().parents[1] / "apps/studio/resources"
VALIDATION = "6350535a3c4119a5b0b93854187ec6cad60ae2c31ea4a6371861d3704beebd27"
DIAGNOSTIC = "5e65c8ab9f716e8e1987848bc8fc478246ae15878eb0cbe4be4bb5480d488a31"
PROJECTION = "685cb40a81c6888239217ad397d3b455a687afeec7eff9255f42b3e2a96a428d"
# SHA-256 of the 21 binary run.json digests in family ID order, then seed order.
RUNS = "3f97d077d27f7c5285167e8fc36f4c26827282565f0d9499b1b40f1b77eeb796"

Record = dict[str, Any]


def pinned(path: Path, expected: str) -> Record:
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError("Changed study input")
    data: Record = json.loads(raw)
    return data


def read_runs(study: Path, families: Record) -> dict[tuple[str, int], Record]:
    # Authenticate the complete grid before parsing private histories or predictions.
    records = {}
    digest = hashlib.sha256()
    for family, result in sorted(families.items()):
        for score in result["seeds"]:
            seed = score["seed"]
            raw = (study / f"{family}-{seed}" / "run.json").read_bytes()
            digest.update(hashlib.sha256(raw).digest())
            records[family, seed] = raw
    if digest.hexdigest() != RUNS:
        raise ValueError("Changed run grid")
    return {key: json.loads(raw) for key, raw in records.items()}


def replay(report: Record) -> Record:
    fields = ("correct", "missed", "extra", "wrong")
    return {
        "signs": report["signs"],
        "controls": report["controls"],
        "by_family": {
            family: {seed: {k: row[k] for k in fields} for seed, row in seeds.items()}
            for family, seeds in report["by_family"].items()
        },
    }


def project(study: Path) -> dict[str, Record]:
    # Only the byte-pinned aggregate validation report is already suitable for Studio.
    summary = pinned(study / "validation.json", VALIDATION)
    del summary["checkpoint_grid_sha256"]
    summary["replay"] = replay(pinned(study / "diagnostic.json", DIAGNOSTIC))
    manifest = pinned(study / "projection.json", PROJECTION)["manifest"]
    labels = summary["labels"]
    truth = [
        labels.index(sample["label"])
        for sample in manifest["samples"]
        if sample["partition"] == "validation"
    ]
    runs = read_runs(study, summary["families"])
    curves: Record = {}
    confusion: Record = {}
    fields = ("epoch", "accuracy", "loss", "val_accuracy", "val_loss")
    for family, result in summary["families"].items():
        curves[family] = {}
        confusion[family] = {}
        pooled = [[0] * len(labels) for _ in labels]
        for score, cost in zip(result["seeds"], result["compute"], strict=True):
            seed = score["seed"]
            run = runs[family, seed]
            matrix = [[0] * len(labels) for _ in labels]
            predictions = run["checkpoint"]["validation_predictions"]
            for actual, predicted in zip(truth, predictions, strict=True):
                matrix[actual][predicted] += 1
                pooled[actual][predicted] += 1
            history = [{k: row[k] for k in fields} for row in run["history"]]
            best = max(history, key=lambda row: row["val_accuracy"])
            if (
                run["status"] != "succeeded"
                or run["settings"]["architecture"]["id"] != family
                or run["settings"]["seed"] != seed
                or cost["seed"] != seed
                or run["label_order"] != labels
                or len(history) != cost["epochs"]
                or best["epoch"] != cost["best_epoch"]
                or best["val_accuracy"] != score["accuracy"]
                or sum(row[i] for i, row in enumerate(matrix)) / len(truth) != score["accuracy"]
            ):
                raise ValueError("Run and validation summary disagree")
            curves[family][str(seed)] = history
            confusion[family][str(seed)] = matrix
        if pooled != result.pop("confusion"):
            raise ValueError("Inconsistent confusion counts")
    return {"summary": summary, "curves": curves, "confusion": confusion}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--study", type=Path, required=True, help="Original private study directory"
    )
    parser.add_argument(
        "--output", type=Path, default=OUTPUT, help="Defaults to apps/studio/resources"
    )
    parser.add_argument("--check", action="store_true", help="Check existing files without writing")
    args = parser.parse_args()
    try:
        reports = project(args.study)
        if not args.check:
            args.output.mkdir(parents=True, exist_ok=True)
        for name, data in reports.items():
            path = args.output / f"{name}.json"
            raw = (json.dumps(data, sort_keys=True, allow_nan=False, indent=2) + "\n").encode()
            if args.check:
                if path.read_bytes() != raw:
                    parser.error(f"Studio {name} differs from the reviewed study")
            else:
                path.write_bytes(raw)
    except (OSError, ValueError):
        # Never print private input paths or values in a failed export.
        parser.error("Check the original #99 study files and Studio output directory")


if __name__ == "__main__":
    main()
