"""Freeze the reviewed split, verified feature version and model matrix before fitting."""

import json
import platform
from pathlib import Path
from typing import Any

from signlab_contracts.presets import presets
from signlab_storage import LocalStore

from signlab_worker.features.batch import Projection, build
from signlab_worker.features.registration import register_projection
from signlab_worker.training.eligibility import read_bounded
from signlab_worker.training.inputs import LABELS, Manifest, _check_split, unique_fields
from signlab_worker.training.paired import DETECTOR
from signlab_worker.training.records import create_directory, digest, provenance
from signlab_worker.training.registry import FAMILIES, Experiment, baseline, preset
from signlab_worker.training.splits import SplitReceipt, digest_json

from .metrics import RULES, SEEDS

THREADS = 2
TIMEOUT = 900
MAX_PARAMETERS = 300_000
OPTIMIZER: dict[str, Any] = {
    "optimizer": "Adam",
    "learning_rate": 0.0003,
    "batch_size": 32,
    "loss": "sparse_categorical_crossentropy",
    "patience": 8,
    "monitor": "val_accuracy",
}


def matrix(source: Projection, version: str) -> dict[str, Experiment]:
    return {
        f"{family}-{seed}": Experiment(
            plan="v2",
            split=source.manifest.split_id,
            seed=seed,
            threads=THREADS,
            epochs=30,
            architecture=preset(family),
            features=baseline(),
            label_order=LABELS,
            dataset_version=version,
            receipt_sha256=source.receipt.sha256,
        )
        for seed in SEEDS
        for family in FAMILIES
    }


def definition(
    source: Projection, version: str, features: str, review: str | None
) -> dict[str, Any]:
    manifest, receipt = source.manifest, source.receipt
    receipt.require_arm(manifest)
    _check_split(manifest)
    if (
        manifest.plan != "signlab-desktop-preprocessing/2"
        or source.stream_ids
        or len(source.raw_ids) != len(manifest.samples)
    ):
        raise ValueError("Expected the complete v2 single-hand projection")
    jobs = matrix(source, version)
    env = provenance(next(iter(jobs.values())))
    del env["settings"]
    return {
        "format": "signlab-architecture-comparison/1",
        "source_manifest": receipt.source_sha256,
        "split_sha256": receipt.sha256,
        "membership_sha256": receipt.eligible_sha256,
        "grouping": receipt.grouping,
        "unknown_sessions": receipt.unknown_sessions,
        "counts": dict(receipt.counts),
        "raw_ids_sha256": digest_json(source.raw_ids),
        "labels": list(LABELS),
        "boundaries": "isolated source clip, no live detector",
        "normalization": receipt.normalization,
        "feature_plan_sha256": presets()["A"].sha256,
        "version": version,
        "feature_bytes_sha256": features,
        "diagnostic_review_sha256": review,
        "detector_sha256": digest(DETECTOR),
        "settings": {key: job.model_dump(mode="json") for key, job in jobs.items()},
        "provenance": env,
        "processor": platform.processor(),
        "budget": {
            "preset_count_per_family": 1,
            "concurrent_fits": 1,
            "max_trainable": MAX_PARAMETERS,
            "seconds_per_attempt": TIMEOUT,
            "checkpoint": "earliest maximum",
            **OPTIMIZER,
        },
        "selection": RULES,
    }


def write(path: Path, payload: object) -> None:
    raw = json.dumps(payload, sort_keys=True, allow_nan=False, indent=2)
    with path.open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(raw + "\n")


def read(path: Path) -> dict[str, Any]:
    obj = json.loads(read_bounded(path, 8_000_000), object_pairs_hook=unique_fields)
    if not isinstance(obj, dict):
        raise TypeError("Expected JSON object")
    return obj


def freeze(
    study: Path,
    store: LocalStore,
    manifest: Path,
    split: str,
    receipt: Path,
    split_pin: str,
    review: Path | None = None,
) -> str:
    for path in (manifest, review):
        if path and study.resolve().is_relative_to(path.resolve().parent):
            raise ValueError("Keep the study outside the input directories")
    approved = SplitReceipt.verified(read_bounded(receipt, 8_000_000), split_pin)
    arm, keys = register_projection(store, source=manifest, split=split, receipt=approved)
    source = Projection(arm, approved, keys)
    dataset = build(store, presets()["A"], source).dataset
    plan = definition(
        source, dataset.version, dataset.output.sha256, digest(review) if review else None
    )
    folder = create_directory(study)
    (folder / "split.json").write_bytes(approved.canonical())
    write(folder / "projection.json", {"manifest": arm.model_dump(mode="json"), "raw_ids": keys})
    write(folder / "protocol.json", plan)
    return digest(folder / "protocol.json")


def verify(study: Path, store: LocalStore, pin: str) -> tuple[Projection, dict[str, Any]]:
    path = study / "protocol.json"
    if digest(path) != pin:
        raise ValueError("Changed comparison protocol")
    plan = read(path)
    receipt = SplitReceipt.verified(
        read_bounded(study / "split.json", 8_000_000), plan["split_sha256"]
    )
    data = read(study / "projection.json")
    arm = Manifest.model_validate_json(json.dumps(data["manifest"]))
    source = Projection(arm, receipt, tuple(data["raw_ids"]))
    dataset = store.manifest(plan["version"])
    if dataset is None or plan != definition(
        source, dataset.version, dataset.output.sha256, plan["diagnostic_review_sha256"]
    ):
        raise ValueError("Changed comparison inputs or environment")
    return source, plan
