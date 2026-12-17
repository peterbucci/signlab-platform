"""No TensorFlow import or real data required to test the report and its refusal paths."""

import json
from pathlib import Path
from shutil import copytree
from typing import Any

import pytest
from signlab_storage import LocalStore

from signlab_worker.comparison.__main__ import main
from signlab_worker.comparison.fit import run_all
from signlab_worker.comparison.metrics import BASELINE, SEEDS
from signlab_worker.comparison.protocol import OPTIMIZER, matrix, read, verify, write
from signlab_worker.comparison.report import collect, signer_sensitivity
from signlab_worker.training.eligibility import audit
from signlab_worker.training.example import write_example
from signlab_worker.training.inputs import LABELS
from signlab_worker.training.records import digest
from signlab_worker.training.registry import FAMILIES
from signlab_worker.training.splits import digest_json


def test_sensitivity_omits_an_entire_signer_across_seeds() -> None:
    dense = {seed: [0, 1, 1] for seed in SEEDS}
    other = {seed: [1, 0, 0] for seed in SEEDS}
    assert signer_sensitivity([0, 1, 0], ["a", "a", "b"], dense, other) == [-1.0, 1.0]
    assert signer_sensitivity([0, 1, 0], ["a"] * 3, dense, other) is None


def _save(folder: Path, pin: str, run: dict[str, Any]) -> None:
    path = folder / "run.json"
    path.write_text(json.dumps(run), encoding="utf-8")
    (folder / "cost.json").write_text(
        json.dumps(
            {
                "cpu_seconds": 1,
                "peak_bytes": 1000,
                "protocol_sha256": pin,
                "run_sha256": digest(path),
            }
        ),
        encoding="utf-8",
    )


@pytest.fixture(scope="module")
def grid(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, LocalStore, str]:
    root = tmp_path_factory.mktemp("grid")
    raw = write_example(root / "source", "v2")
    split = audit(raw, split="groups-1").split
    receipt = root / "split.json"
    receipt.write_bytes(split.canonical())
    study = root / "study"
    assert (
        main(
            [
                "freeze",
                "--study",
                str(study),
                "--store",
                str(root / "store"),
                "--manifest",
                str(raw),
                "--split",
                "groups-1",
                "--receipt",
                str(receipt),
                "--split-sha256",
                split.sha256,
            ]
        )
        == 0
    )
    pin = digest(study / "protocol.json")
    store = LocalStore(root / "store")
    source, plan = verify(study, store, pin)
    truth = [LABELS.index(s.label) for s in source.manifest.samples if s.partition == "validation"]
    for key, job in matrix(source, plan["version"]).items():
        folder = study / key
        folder.mkdir()
        write(study / f"{key}.json", {"wall_seconds": 2, "status": "finished"})
        graph = {
            "architecture": job.architecture.model_dump(mode="json"),
            "parameters": 10,
            "trainable_parameters": 10,
        }
        weight = folder / "best.keras"
        weight.write_bytes(key.encode())
        run = {
            **plan["provenance"],
            **OPTIMIZER,
            "format": "signlab-architecture-run/1",
            "status": "succeeded",
            "settings": job.model_dump(mode="json"),
            "receipt_sha256": job.receipt_sha256,
            "dataset_version": job.dataset_version,
            "dataset_id": source.manifest.dataset_id,
            "split_order_sha256": plan["membership_sha256"],
            "feature_plan_sha256": plan["feature_plan_sha256"],
            "feature_bytes_sha256": plan["feature_bytes_sha256"],
            "label_order": list(LABELS),
            "train_count": 15,
            "validation_count": len(truth),
            "best_epoch": 1,
            "history": [{"epoch": n, "val_accuracy": 1.0} for n in range(1, 10)],
            "checkpoint": {
                "graph": {**graph, "graph_sha256": digest_json(graph)},
                "epoch": 1,
                "parameters": 10,
                "size_bytes": weight.stat().st_size,
                "file": weight.name,
                "sha256": digest(weight),
                "weights_changed": True,
                "initial_weights_sha256": "a" * 64,
                "seeded_weights_sha256": "a" * 64,
                "reload_max_absolute_error": 0,
                "training_ms": 100,
                "val_accuracy": 1.0,
                "validation_predictions": truth,
                "validation_inference_ms": [1, 2, 3, 4, 5],
            },
        }
        _save(folder, pin, run)
    return study, store, pin


def test_completed_grid_is_reusable_and_report_is_aggregate(
    grid: tuple[Path, LocalStore, str],
) -> None:
    study, _, pin = grid
    run_all(*grid)
    args = [
        "report",
        "--study",
        str(study),
        "--store",
        str(study.parent / "store"),
        "--protocol-sha256",
        pin,
    ]
    assert main(args) == 0
    path = study / "validation.json"
    report = read(path)
    assert report["scope"] == "synthetic"
    assert report["reference"] == BASELINE
    assert report["families"].keys() == FAMILIES.keys()
    assert report["families"][BASELINE]["median_ms"] == 3
    assert report["families"][BASELINE]["p95_ms"] == 5
    for field in ("validation_predictions", "signer_id", "artifact_id", "dataset_id"):
        assert field not in path.read_text()
    assert main([*args[:-1], "0" * 64]) == 1
    assert read(path) == report


@pytest.mark.parametrize(
    "change",
    [
        "timeout",
        "over_budget",
        "missing",
        "file",
        "failure",
        "settings",
        "historical",
        "accuracy",
        "early",
        "digest",
        "memory",
    ],
)
def test_incomplete_or_inconsistent_attempt_blocks_selection(
    grid: tuple[Path, LocalStore, str],
    change: str,
    tmp_path: Path,
) -> None:
    original, store, pin = grid
    study = copytree(original, tmp_path / "study")
    source, protocol = verify(study, store, pin)
    folder = study / f"{BASELINE}-42"
    run = read(folder / "run.json")
    if change == "timeout":
        folder.with_suffix(".json").write_text('{"status":"timeout"}')
    elif change == "over_budget":
        folder.with_suffix(".json").write_text('{"status":"finished", "wall_seconds":901}')
    elif change == "missing":
        (folder / "cost.json").unlink()
    elif change == "file":
        (folder / "best.keras").write_bytes(b"other")
    elif change == "digest":
        (folder / "run.json").write_text("{}")
    elif change == "memory":
        cost = read(folder / "cost.json")
        cost["peak_bytes"] = 0
        (folder / "cost.json").write_text(json.dumps(cost))
    else:
        if change == "failure":
            run["status"] = "unavailable"
        elif change == "settings":
            run["settings"]["seed"] = 43
        elif change == "historical":
            run["checkpoint"]["initial_weights_sha256"] = "b" * 64
        elif change == "accuracy":
            run["checkpoint"]["validation_predictions"] = [0] * 5
        elif change == "early":
            run["history"].pop()
        _save(folder, pin, run)
    with pytest.raises((ValueError, OSError)):
        collect(study, pin, source, protocol)


def test_cannot_overwrite_active_attempt(
    grid: tuple[Path, LocalStore, str], tmp_path: Path
) -> None:
    original, store, pin = grid
    study = copytree(original, tmp_path / "study")
    (study / f"{BASELINE}-42.json").unlink()
    before = digest(study / f"{BASELINE}-42" / "cost.json")
    with pytest.raises(ValueError, match="active"):
        run_all(study, store, pin)
    assert digest(study / f"{BASELINE}-42" / "cost.json") == before


def test_replay_is_optional_and_cannot_modify_the_decision(
    grid: tuple[Path, LocalStore, str],
    tmp_path: Path,
) -> None:
    from signlab_worker.comparison.report import report

    original, store, pin = grid
    study = copytree(original, tmp_path / "study")
    report(study, store, pin)
    decision = digest(study / "validation.json")
    with pytest.raises(ValueError, match="reviewed session"):
        report(study, store, pin, review=tmp_path / "unregistered.json")
    assert digest(study / "validation.json") == decision
    assert not (study / "diagnostic.json").exists()
