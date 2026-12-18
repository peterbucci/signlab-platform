"""Materialize the reviewed streams once, before fitting or comparing anything."""

import hashlib
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np

from signlab_worker.comparison.protocol import write
from signlab_worker.training.inputs import LABELS
from signlab_worker.training.records import create_directory, digest

from .features import NAMES, RECIPES, extract
from .source import MEMBERSHIP_SHA256, clips, reviewed

BASELINE_SHA256 = "d0776cc1e5f28a2b05f35b2e6b7c660e31d7e47cee5116a237d7433be05f42aa"


def recipes() -> dict[str, Any]:
    return {name: plan.model_dump(mode="json") for name, plan in RECIPES.items()}


def build(root: Path, manifest: Path, receipt: Path, split_sha256: str, study: Path) -> str:
    if any(
        study.resolve().is_relative_to(src.resolve())
        for src in (root, manifest.parent, receipt.parent)
    ):
        raise ValueError("Keep output separate from inputs")
    source = reviewed(manifest, receipt, split_sha256)
    folder = create_directory(study)
    write(folder / "recipes.json", recipes())
    count = len(source.samples)
    blocks = {
        name: np.lib.format.open_memmap(
            folder / f"{name}.npy",
            mode="w+",
            dtype="<f4",
            shape=(count, *RECIPES["A-forearm-left" if name == "A-forearm" else name].shape),
        )
        for name in NAMES
    }
    association: Counter[str] = Counter()
    baseline = hashlib.sha256()
    for i, (row, pair) in enumerate(zip(source.samples, clips(root, source), strict=True)):
        features, side, uncertain = extract(*pair)
        association[side or "unresolved"] += 1
        association["any_ambiguous_detection"] += int(uncertain)
        for name, block in blocks.items():
            block[i] = features[name]
        baseline.update(blocks["A"][i].tobytes())
        if (i + 1) % 200 == 0:
            print(f"Verified {i + 1}/{count} clips", flush=True)
    for block in blocks.values():
        block.flush()
    if baseline.hexdigest() != BASELINE_SHA256:
        raise ValueError("Plan A differs from the #99 reference")
    write(
        folder / "cache.json",
        {
            "format": "signlab-landmark-inputs/1",
            "manifest": digest(manifest),
            "split": split_sha256,
            "membership": MEMBERSHIP_SHA256,
            "labels": [LABELS.index(s.label) for s in source.samples],
            "train": [s.partition == "train" for s in source.samples],
            "association": dict(association),
            "recipes": digest(folder / "recipes.json"),
            "features": {name: digest(folder / f"{name}.npy") for name in NAMES},
            "baseline": baseline.hexdigest(),
        },
    )
    return digest(folder / "cache.json")
