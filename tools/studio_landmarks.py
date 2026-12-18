"""Publish or recheck the reviewed development-only landmark results in Studio."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any

REPORT = "763d7c822228495774a5e3d2d9c196d1298b3be2006d6f414e844491753d2673"
OUTPUT = Path(__file__).resolve().parents[1] / "apps/studio/resources/landmarks.json"
COHORTS = ("matched", "full")
ORDER = ("A", "A-image", "A-body", "A-arms", "B", "C", "D", "A-forearm", "C-distance", "C-torso")


def snapshot(data: bytes) -> dict[str, Any]:
    # Approve exactly one verified aggregate. Never accept arbitrary run directories
    # or copy individual predictions, clip keys, environmental metadata or paths.
    if hashlib.sha256(data).hexdigest() != REPORT:
        raise ValueError("Use the original verified #76 validation report")
    report = json.loads(data)
    result: dict[str, Any] = {
        "format": "signlab-studio-landmarks/1",
        "scope": report["scope"],
        "protocol_sha256": report["protocol_sha256"],
        "report_sha256": REPORT,
        "labels": report["labels"],
        "matched_train": report["matched_train"],
        "shortlist": report["shortlist"],
        "support": {
            name: {part: sum(report["support"][name][part]) for part in ("train", "validation")}
            for name in ORDER
        },
        "plans": {},
        "pairs": {},
    }
    for name in ORDER:
        plan = report["plans"][name]
        if "compute" not in plan:
            continue
        cost = plan["compute"]
        entry: dict[str, Any] = {
            "compute": {
                "training_s": round(cost["training_ms"] / 1000, 1),
                "median_ms": round(cost["median_ms"], 2),
                "p95_ms": round(cost["p95_ms"], 2),
            }
        }
        for cohort in COHORTS:
            score = plan[cohort]
            fields = ("count", "by_sign", "correct", "confusion", "misses_by_sign")
            entry[cohort] = {key: score[key] for key in fields}
            entry[cohort]["seeds"] = [
                {"seed": row["seed"], "correct": row["correct"]} for row in score["seeds"]
            ]
        result["plans"][name] = entry
        for ref, pair in report["pairs"].get(name, {}).items():
            result["pairs"].setdefault(name, {})[ref] = {
                cohort: {key: pair[cohort][key] for key in ("gains", "losses", "wins")}
                for cohort in COHORTS
            }
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--study", required=True, type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    with (args.study / "validation.json").open("rb") as source:
        reviewed = snapshot(source.read(1_000_000))
    if args.check:
        if json.loads(OUTPUT.read_bytes()) != reviewed:
            raise SystemExit("Studio landmark snapshot differs from the reviewed report")
        print("Studio landmark snapshot matches #76")
    else:
        OUTPUT.write_text(json.dumps(reviewed, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
