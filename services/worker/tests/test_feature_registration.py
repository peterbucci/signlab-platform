"""Exercise the authorization bridge with generated observations only."""

import hashlib
import json
from pathlib import Path

import numpy as np
import pytest
from signlab_storage import LocalStore, StorageError

from signlab_worker.features.registration import register_projection
from signlab_worker.training.eligibility import audit
from signlab_worker.training.example import write_example


@pytest.fixture
def source(tmp_path: Path) -> Path:
    return write_example(tmp_path / "input", "v1")


@pytest.fixture
def reviewed(source: Path) -> Path:
    data = json.loads(source.read_bytes())
    data.pop("plan")
    data.update(format="signlab-centering-development/1", dataset_id="reviewed", review_id="r1")
    for i, row in enumerate(data["samples"]):
        row.update(
            source_manifest_sha256="a" * 64,
            origin="participant" if i % 2 else "licensed",
            permission_id=f"permit-{i}",
            permitted_use="training",
            route="raw-hand",
        )
    short = source.parent / "clip-5.npy"
    np.save(short, np.zeros((9, 21, 3), dtype=np.float32), allow_pickle=False)
    data["samples"][5]["sha256"] = hashlib.sha256(short.read_bytes()).hexdigest()
    source.write_bytes(json.dumps(data).encode())
    return source


def test_review_and_exclusions_are_preserved(tmp_path: Path, reviewed: Path) -> None:
    store = LocalStore(tmp_path / "store")
    review = audit(reviewed, split="groups-1")
    arm, ids = register_projection(store, source=reviewed, split="groups-1", receipt=review.split)
    assert arm == review.v2
    assert len(set(ids)) == len(list((tmp_path / "store").glob("source-*.json"))) == 19
    for sample, key in zip(arm.samples, ids, strict=True):
        index = int(sample.artifact_id.removeprefix("clip-"))
        assert index != 5
        artifact = store.verify(key)
        assert artifact.sha256 == sample.sha256
        assert artifact.kind == "landmarks"
        assert artifact.origin == ("participant" if index % 2 else "licensed")
        assert artifact.permission_id == f"permit-{index}"
        assert artifact.permitted_uses == ("training",)
    assert register_projection(
        LocalStore(tmp_path / "store"), source=reviewed, split="groups-1", receipt=review.split
    ) == (arm, ids)


def test_exact_example_gets_synthetic_permissions(tmp_path: Path, source: Path) -> None:
    review = audit(source, split="groups-1")
    store = LocalStore(tmp_path / "store")
    arm, ids = register_projection(store, source=source, split="groups-1", receipt=review.split)
    assert arm == review.v2 and len(ids) == 20
    for key in ids:
        artifact = store.verify(key)
        assert artifact.origin == "synthetic"
        assert artifact.permission_id == "generated"
        assert artifact.permitted_uses == ("training",)


def test_changed_permission_never_registered(tmp_path: Path, reviewed: Path) -> None:
    receipt = audit(reviewed, split="groups-1").split
    store = LocalStore(tmp_path / "store")
    reviewed.write_bytes(reviewed.read_bytes().replace(b"permit-2", b"forged"))
    with pytest.raises(ValueError, match="receipt"):
        register_projection(store, source=reviewed, split="groups-1", receipt=receipt)
    assert not (tmp_path / "store").exists()


def test_swap_after_audit_leaves_no_permission_records(
    tmp_path: Path, reviewed: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    receipt = audit(reviewed, split="groups-1").split
    store = LocalStore(tmp_path / "store")
    approve = store.approve

    def swap(name: str, root: Path) -> None:
        approve(name, root)
        (root / "clip-19.npy").write_bytes(b"changed")

    monkeypatch.setattr(store, "approve", swap)
    with pytest.raises(StorageError, match="changed"):
        register_projection(store, source=reviewed, split="groups-1", receipt=receipt)
    assert not list((tmp_path / "store").glob("source-*.json"))


@pytest.mark.parametrize("destination", [".", "input", "input/store"])
def test_roots_cannot_overlap(tmp_path: Path, source: Path, destination: str) -> None:
    receipt = audit(source, split="groups-1").split
    with pytest.raises(StorageError, match="overlap"):
        register_projection(
            LocalStore(tmp_path / destination), source=source, split="groups-1", receipt=receipt
        )
