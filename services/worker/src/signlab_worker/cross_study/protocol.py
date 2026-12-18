"""Freeze the #100 model × plan grid from the exact #76 development cache."""

from pathlib import Path
from typing import Any

from signlab_storage.files import checked, disjoint, private_path

from signlab_worker.comparison.protocol import read, write
from signlab_worker.landmark_study.metrics import SEEDS
from signlab_worker.landmark_study.protocol import SOURCE_SHA256, Cohort
from signlab_worker.landmark_study.protocol import definition as landmark_definition
from signlab_worker.landmark_study.source import MEMBERSHIP_SHA256, SPLIT_SHA256
from signlab_worker.training.records import create_directory, digest
from signlab_worker.training.registry import preset
from signlab_worker.training.splits import digest_json

from .fit import FAMILIES, expected_parameters
from .metrics import CELLS, PLANS, RULES

CACHE = "5d174ba4588fcacd7fd12ac11f94c548bcbb179a82c98aaa1990acac2c01178f"
MATCHED = "1c9c0b397ab14868230907b853e3a1935f00cb526540c719ff1dc943d51a77d7"
Record = dict[str, Any]


def definition(cache: Path, manifest: Path) -> tuple[Record, Cohort]:
    # Recheck the #25 split, ordered feature bytes, masks, recipes and train-only
    # statistics. No #76 predictions or weights enter the new experiment.
    base, cohort = landmark_definition(cache, manifest, CACHE)
    if (
        cohort.plans != PLANS
        or base["matched_sha256"] != MATCHED
        or (base["matched_train"], base["matched_validation"]) != (2475, 693)
    ):
        raise ValueError("Expected the frozen three-plan intersection")
    here = Path(__file__).parent
    dependencies = [*here.glob("*.py"), *(here.parent / "comparison").glob("*.py")]
    base["provenance"]["cross_code_sha256"] = digest_json(
        {p.relative_to(here.parent).as_posix(): digest(p) for p in dependencies}
    )
    del base["architecture"]
    return {
        **base,
        "format": "signlab-cross-study/1",
        "manifest_sha256": SOURCE_SHA256,
        "membership_sha256": MEMBERSHIP_SHA256,
        "split_sha256": SPLIT_SHA256,
        "hypotheses": [
            "Wrist paths improve Please recall in each family.",
            "Shoulder-relative coordinates improve on the image path.",
            "The highest mean validation accuracy changes family across plans.",
        ],
        "architectures": {f: preset(f).model_dump(mode="json") for f in FAMILIES},
        "cells": {
            name: {
                "family": family,
                "plan": plan,
                "parameters": expected_parameters(family, base["plans"][plan]["width"]),
            }
            for name, (family, plan) in CELLS.items()
        },
        "batches": [[seed, family] for seed in SEEDS for family in FAMILIES],
        "parallel_plans": list(PLANS),
        "selection": RULES,
        "graph": "deferred: no frozen graph or matched graph mask contract in the shortlist",
    }, cohort


def freeze(study: Path, cache: Path, manifest: Path) -> str:
    target = private_path(study.absolute())
    disjoint(target, cache.resolve())
    disjoint(target, manifest.resolve().parent)
    protocol, _ = definition(cache, manifest)
    folder = create_directory(study)
    write(folder / "protocol.json", protocol)
    return digest(folder / "protocol.json")


def verify(study: Path, cache: Path, manifest: Path, pin: str) -> tuple[Record, Cohort]:
    private_path(checked(study))
    source = checked(study / "protocol.json")
    if digest(source) != pin:
        raise ValueError("Changed protocol")
    frozen = read(source)
    current, cohort = definition(cache, manifest)
    if frozen != current:
        raise ValueError("Changed features, split, code, environment or decision rule")
    return frozen, cohort
