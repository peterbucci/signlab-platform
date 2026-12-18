"""Check frozen inputs, matched row order and private attempt integrity."""

import hashlib
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from signlab_worker.comparison.protocol import read, write
from signlab_worker.cross_study import protocol, runner
from signlab_worker.cross_study.fit import FAMILIES, expected_parameters
from signlab_worker.cross_study.metrics import PLANS, key
from signlab_worker.landmark_study.features import prepare
from signlab_worker.landmark_study.protocol import Cohort
from signlab_worker.training.inputs import Examples
from signlab_worker.training.records import digest


def cohort() -> Cohort:
    labels = np.tile(np.arange(5, dtype=np.int64), 6)
    train = np.arange(len(labels)) < 15
    masks = {plan: np.ones_like(train) for plan in PLANS}
    masks["A-body"][[0, 29]] = False
    return Cohort(labels, train, masks, masks["A-body"].copy(), PLANS)


def test_refuse_changed_protocol_or_cache(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    cache, manifest = tmp_path / "cache", tmp_path / "input" / "manifest.json"
    study = tmp_path / "study"
    monkeypatch.setattr(protocol, "definition", lambda *_: ({"cache": "first"}, cohort()))
    pin = protocol.freeze(study, cache, manifest)
    assert protocol.verify(study, cache, manifest, pin)[0] == {"cache": "first"}
    with pytest.raises(FileExistsError):
        protocol.freeze(study, cache, manifest)
    with pytest.raises(ValueError, match="Changed protocol"):
        protocol.verify(study, cache, manifest, "0" * 64)
    monkeypatch.setattr(protocol, "definition", lambda *_: ({"cache": "second"}, cohort()))
    with pytest.raises(ValueError, match="Changed features"):
        protocol.verify(study, cache, manifest, pin)


@pytest.mark.parametrize("plan", PLANS)
def test_split_order_and_plan_identity(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, plan: str
) -> None:
    c = cohort()
    family = FAMILIES[1]
    name = key(family, plan)
    available = c.eligible[plan]
    train = c.matched & c.train
    x = np.ones((len(c.labels), 30, 126 if plan == "A" else 130), np.float32)
    x[:, :, 0] = np.arange(len(x))[:, None]
    x[~available, :, 126:] = np.nan
    path = tmp_path / f"{plan}.npy"
    np.save(path, x)
    dense, _ = prepare(x[available], train[available])
    width = dense.shape[-1]
    sha = hashlib.sha256(dense.tobytes()).hexdigest()
    params = expected_parameters(family, width)
    frozen = {
        "features": {plan: digest(path)},
        "plans": {plan: {"width": width, "sha256": sha}},
        "cells": {name: {"parameters": params}},
    }
    folder = tmp_path / f"{name}-42"
    folder.mkdir()

    def fake(
        training: Examples,
        validation: Examples,
        *,
        scoring: Examples,
        family: str,
        seed: int,
        checkpoint: Path,
    ) -> dict[str, Any]:
        assert family == FAMILIES[1]
        for (features, labels), mask in zip(
            (training, validation, scoring),
            (train, c.matched & ~c.train, available & ~c.train),
            strict=True,
        ):
            np.testing.assert_array_equal(features[:, 0, 0], np.flatnonzero(mask))
            np.testing.assert_array_equal(labels, c.labels[mask])
        checkpoint.write_bytes(b"weights")
        return {
            "width": width,
            "parameters": params,
            "seed": seed,
            "weights_changed": True,
            "history": [{"epoch": 1, "val_accuracy": 1.0}],
            "val_accuracy": 1.0,
            "epoch": 1,
            "sha256": digest(checkpoint),
            "size_bytes": 7,
        }

    monkeypatch.setattr(runner, "fit_cell", fake)
    monkeypatch.setattr(runner, "peak_bytes", lambda: 2048)
    runner.attempt(folder, tmp_path, name, 42, "pin", frozen, c)
    receipt = folder / "receipt.json"
    run = folder / "run.json"
    write(receipt, {"status": "finished", "wall_seconds": 1.2, "run_sha256": digest(run)})
    result = runner.completed(tmp_path, name, 42, "pin", frozen)
    assert result["input_sha256"] == sha and result["wall_seconds"] == 1.2
    assert result["peak_bytes"] == 2048
    # Even a valid receipt for a run with identical input width cannot rename a plan.
    changed = read(run)
    changed["plan"] = "A-image" if plan == "A-body" else "A-body"
    run.unlink()
    receipt.unlink()
    write(run, changed)
    write(receipt, {"status": "finished", "wall_seconds": 1.2, "run_sha256": digest(run)})
    with pytest.raises(ValueError, match="architecture or landmark"):
        runner.completed(tmp_path, name, 42, "pin", frozen)


def test_interrupted_claim_blocks_resume_and_report(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    name = key(FAMILIES[0], "A")
    (tmp_path / f"{name}-42").mkdir()
    frozen = {"batches": [[42, FAMILIES[0]]], "plans": {"A": {}}}
    monkeypatch.setattr(runner, "verify", lambda *_: (frozen, cohort()))
    for action in (runner.run, runner.report):
        with pytest.raises(ValueError, match="Invalid input file"):
            action(tmp_path, tmp_path, tmp_path, "pin")
    assert len(list(tmp_path.iterdir())) == 1


def test_duplicate_checkpoints_cannot_produce_a_shortlist(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(runner, "verify", lambda *_: ({}, cohort()))
    monkeypatch.setattr(runner, "completed", lambda *_: {"sha256": "reused"})
    with pytest.raises(ValueError, match="Reused checkpoint"):
        runner.report(tmp_path, tmp_path, tmp_path, "pin")
    assert not (tmp_path / "validation.json").exists()
