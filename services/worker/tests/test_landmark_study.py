"""Protocol, ordering, failure and replay checks with generated arrays only."""

import hashlib
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from signlab_worker.comparison.protocol import read, write
from signlab_worker.landmark_study import protocol, runner
from signlab_worker.landmark_study.features import NAMES, prepare
from signlab_worker.training.inputs import Examples
from signlab_worker.training.records import digest


def example() -> protocol.Cohort:
    labels = np.tile(np.arange(5), 10)
    train = np.arange(len(labels)) % 2 == 0
    masks = {name: np.zeros_like(train) for name in NAMES}
    for name in ("A", "A-image", "A-body"):
        masks[name][:] = True
    masks["A-image"][[0, 1]] = False
    masks["A-body"][[2, 3]] = False
    return protocol.cohort(labels, train, masks)


def test_joint_support_by_sign_and_partition_is_required() -> None:
    data = example()
    assert data.plans == ("A", "A-image", "A-body")
    assert np.flatnonzero(~data.matched).tolist() == [0, 1, 2, 3]
    # Overall coverage would pass, but a second loss in one group must fail.
    data.eligible["A-image"][10] = False
    assert protocol.cohort(data.labels, data.train, data.eligible).plans == ("A", "A-body")
    data.eligible["A-image"][10] = True
    data.eligible["A-body"][10] = False
    with pytest.raises(ValueError, match="matched coverage"):
        protocol.cohort(data.labels, data.train, data.eligible)
    data.eligible["A"][49] = False
    with pytest.raises(ValueError, match="Incomplete"):
        protocol.cohort(data.labels, data.train, data.eligible)


def test_wrong_width_and_same_width_swap_fail_before_training(tmp_path: Path) -> None:
    raw = np.ones((10, 30, 130), dtype=np.float32)
    path = tmp_path / "A-body.npy"
    np.save(path, raw)
    pin = digest(path)
    np.testing.assert_array_equal(protocol.load(tmp_path, "A-body", pin), raw)
    np.save(path, raw + 1)
    with pytest.raises(ValueError, match="Changed feature"):
        protocol.load(tmp_path, "A-body", pin)
    np.save(path, raw[:, :, :126])
    with pytest.raises(ValueError, match="shape"):
        protocol.load(tmp_path, "A-body", digest(path))


def test_changed_pin_or_environment_refuses_resume(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def definition(*args: object) -> tuple[dict[str, Any], protocol.Cohort]:
        return {"cache_sha256": "a", "code": 1}, example()

    monkeypatch.setattr(protocol, "definition", definition)
    pin = protocol.freeze(tmp_path, tmp_path, "a")
    protocol.verify(tmp_path, tmp_path, pin)
    with pytest.raises(FileExistsError):
        protocol.freeze(tmp_path, tmp_path, "a")
    with pytest.raises(ValueError, match="protocol"):
        protocol.verify(tmp_path, tmp_path, "b")
    monkeypatch.setattr(protocol, "definition", lambda *_: ({"code": 2}, example()))
    with pytest.raises(ValueError, match="environment"):
        protocol.verify(tmp_path, tmp_path, pin)


def test_scoring_keeps_extra_rows_out_of_checkpoint_choice(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    data = example()
    name = "A-image"
    x = np.ones((50, 30, 130), np.float32)
    x[:, :, 0] = np.arange(50)[:, None]
    path = tmp_path / "A-image.npy"
    np.save(path, x)
    available = data.eligible[name]
    train = data.train & data.matched
    dense, _ = prepare(x[available], train[available])
    feature = hashlib.sha256(dense.tobytes()).hexdigest()
    plan = {"features": {name: digest(path)}, "plans": {name: {"sha256": feature, "width": 131}}}
    folder = tmp_path / "A-image-42"
    folder.mkdir()

    def fake(
        train_data: Examples, val_data: Examples, *, scoring: Examples, seed: int, checkpoint: Path
    ) -> dict[str, Any]:
        for (features, labels), mask in zip(
            (train_data, val_data, scoring),
            (train, ~data.train & data.matched, ~data.train & available),
            strict=True,
        ):
            np.testing.assert_array_equal(features[:, 0, 0], np.flatnonzero(mask))
            np.testing.assert_array_equal(labels, data.labels[mask])
        checkpoint.write_bytes(b"verified")
        return {
            "seed": seed,
            "width": 131,
            "epoch": 1,
            "val_accuracy": 1.0,
            "history": [{"epoch": 1, "val_accuracy": 1.0}],
            "sha256": digest(checkpoint),
            "size_bytes": 8,
            "weights_changed": True,
        }

    monkeypatch.setattr(runner, "fit_cell", fake)
    runner.attempt(tmp_path, name, 42, "test", plan, data)
    write(
        folder / "receipt.json", {"status": "finished", "run_sha256": digest(folder / "run.json")}
    )
    result = runner.completed(tmp_path, name, 42, "test", plan)
    assert result == read(folder / "run.json")
    with pytest.raises(ValueError, match="Incompatible"):
        runner.completed(tmp_path, name, 42, "wrong", plan)
    (folder / "best.keras").write_bytes(b"tampered")
    with pytest.raises(ValueError, match="Incompatible"):
        runner.completed(tmp_path, name, 42, "test", plan)
    (folder / "run.json").write_bytes(b"{}")
    with pytest.raises(ValueError, match="changed fit"):
        runner.completed(tmp_path, name, 42, "test", plan)


def test_missing_run_blocks_report_and_claim_is_not_retried(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(runner, "verify", lambda *_: ({}, example()))
    (tmp_path / "A-42").mkdir()
    with pytest.raises(ValueError, match="Invalid input file"):
        runner.run(tmp_path, tmp_path, "test")
    with pytest.raises(ValueError, match="Invalid input file"):
        runner.report(tmp_path, tmp_path, "test")
    assert not (tmp_path / "validation.json").exists()
