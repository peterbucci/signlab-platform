"""Freeze both eligibility and the #99 comparison settings before opening any checkpoint."""

import hashlib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray
from signlab_storage.files import checked, private_path

from signlab_worker.comparison.metrics import BASELINE
from signlab_worker.comparison.protocol import OPTIMIZER, THREADS, TIMEOUT, read, write
from signlab_worker.training.eligibility import Development, read_bounded
from signlab_worker.training.inputs import LABELS
from signlab_worker.training.records import Schedule, digest, provenance
from signlab_worker.training.registry import preset
from signlab_worker.training.splits import digest_json

from .cache import BASELINE_SHA256, recipes
from .features import MIN_PERCENT, MIN_ROWS, NAMES, RECIPES, Float, Mask, prepare, supported
from .fit import EPOCHS
from .metrics import PLAN_NAMES, RULES, SEEDS
from .source import MEMBERSHIP_SHA256, SPLIT_SHA256

SOURCE_SHA256 = "9dc9228632ecd7d18e36588bf53471d47f77077ddc78022c4e4088ce933ce00c"
HYPOTHESES = {
    "hello": "wrist near head and outward motion",
    "no": "finger shape with limited wrist motion",
    "please": "circular wrist trajectory near the chest",
    "thank you": "wrist near mouth then moving away",
    "yes": "hand orientation relative to forearm",
}


@dataclass(frozen=True)
class Cohort:
    labels: NDArray[np.int64]
    train: Mask
    eligible: dict[str, Mask]
    matched: Mask
    plans: tuple[str, ...]


def cohort(labels: NDArray[np.int64], train: Mask, eligible: dict[str, Mask]) -> Cohort:
    """An arm must cover every sign in both partitions. Never choose subsets by score."""
    if (
        set(eligible) != set(NAMES)
        or not eligible["A"].all()
        or any(
            mask.shape != labels.shape or mask.dtype != bool for mask in (train, *eligible.values())
        )
        or set(labels.tolist()) != set(range(len(LABELS)))
    ):
        raise ValueError("Incomplete comparison")
    groups = [part & (labels == i) for part in (train, ~train) for i in range(len(LABELS))]

    def enough(mask: Mask) -> bool:
        return all(g.any() and (mask & g).sum() * 100 >= MIN_PERCENT * g.sum() for g in groups)

    plans = tuple(name for name in NAMES if enough(eligible[name]))
    if not plans:
        raise ValueError("Incomplete split")
    matched = np.logical_and.reduce([eligible[name] for name in plans])
    if not enough(matched):
        raise ValueError("Insufficient matched coverage")
    return Cohort(labels, train, eligible, matched, plans)


def load(study: Path, name: str, expected: str) -> Float:
    path = checked(study / f"{name}.npy")
    if digest(path) != expected:
        raise ValueError("Changed feature block")
    data: Float = np.load(path, mmap_mode="r", allow_pickle=False)
    key = "A-forearm-left" if name == "A-forearm" else name
    if data.shape[1:] != RECIPES[key].shape or data.dtype != np.float32:
        raise ValueError("Unexpected feature shape")
    return data


def inputs(study: Path, manifest: Path, cache_sha256: str) -> tuple[Cohort, dict[str, Any]]:
    private_path(checked(study.absolute()))
    path = checked(study / "cache.json")
    if digest(path) != cache_sha256:
        raise ValueError("Changed cache")
    cache = read(path)
    raw = read_bounded(manifest, 8_000_000)
    if hashlib.sha256(raw).hexdigest() != SOURCE_SHA256:
        raise ValueError("Changed training review")
    rows = Development.model_validate_json(raw).samples
    if (
        cache["format"] != "signlab-landmark-inputs/1"
        or cache["manifest"] != SOURCE_SHA256
        or cache["membership"] != MEMBERSHIP_SHA256
        or cache["split"] != SPLIT_SHA256
        or cache["baseline"] != BASELINE_SHA256
        or cache["train"] != [s.partition == "train" for s in rows]
        or cache["labels"] != [LABELS.index(s.label) for s in rows]
        or cache["recipes"] != digest(checked(study / "recipes.json"))
        or read(study / "recipes.json") != recipes()
        or NAMES != PLAN_NAMES
    ):
        raise ValueError("Incompatible source or recipes")
    labels = np.asarray(cache["labels"], dtype=np.int64)
    train = np.asarray(cache["train"], dtype=bool)
    masks = {}
    for name in NAMES:
        x = load(study, name, cache["features"][name])
        if len(x) != len(rows) or (
            name == "A" and hashlib.sha256(x.tobytes()).hexdigest() != BASELINE_SHA256
        ):
            raise ValueError("Changed membership or baseline")
        masks[name] = supported(x)
    return cohort(labels, train, masks), cache


def definition(study: Path, manifest: Path, cache_sha256: str) -> tuple[dict[str, Any], Cohort]:
    data, cache = inputs(study, manifest, cache_sha256)
    schedule = Schedule(plan="v2", split="popsign-signer-v1", seed=SEEDS[0], threads=THREADS)
    env = provenance(schedule)
    del env["settings"]
    here = Path(__file__).parent
    sources = [
        *here.glob("*.py"),
        here.parent / "features" / "signals.py",
        here.parent / "extraction" / "views.py",
    ]
    env["study_code_sha256"] = digest_json({p.name: digest(p) for p in sorted(sources)})
    counted = {}
    for name, available in data.eligible.items():
        counted[name] = {
            key: [int((part & available & (data.labels == i)).sum()) for i in range(len(LABELS))]
            for key, part in (("train", data.train), ("validation", ~data.train))
        }
    plans = {}
    for name in data.plans:
        x = load(study, name, cache["features"][name])
        available = data.eligible[name]
        dense, statistics = prepare(x[available], (data.matched & data.train)[available])
        plans[name] = {
            "sha256": hashlib.sha256(dense.tobytes()).hexdigest(),
            "statistics": statistics,
            "width": dense.shape[-1],
        }
    return {
        "format": "signlab-landmark-study/1",
        "hypotheses": HYPOTHESES,
        "labels": list(LABELS),
        "selection": RULES,
        "coverage": {"min_complete_rows": MIN_ROWS, "min_percent_per_sign_per_split": MIN_PERCENT},
        "boundaries": "isolated source clips, no live detector",
        "assignment": "longest reliable track, then lowest ID; secondary by overlap",
        "missing": "gate standardized additions by complete row and append validity",
        "architecture": preset(BASELINE).model_dump(mode="json"),
        "budget": {**OPTIMIZER, "threads": THREADS, "epochs": EPOCHS, "seconds_per_fit": TIMEOUT},
        "cache_sha256": cache_sha256,
        "features": cache["features"],
        "association": cache["association"],
        "support": counted,
        "matched_sha256": digest_json(data.matched.tolist()),
        "matched_train": int((data.matched & data.train).sum()),
        "matched_validation": int((data.matched & ~data.train).sum()),
        "plans": plans,
        "order": list(data.plans),
        "provenance": env,
    }, data


def freeze(study: Path, manifest: Path, cache_sha256: str) -> str:
    plan, _ = definition(study, manifest, cache_sha256)
    write(study / "protocol.json", plan)
    return digest(study / "protocol.json")


def verify(study: Path, manifest: Path, pin: str) -> tuple[dict[str, Any], Cohort]:
    file = checked(study / "protocol.json")
    if digest(file) != pin:
        raise ValueError("Changed protocol")
    plan = read(file)
    current, data = definition(study, manifest, plan["cache_sha256"])
    if plan != current:
        raise ValueError("Changed inputs, environment or rules")
    return plan, data
