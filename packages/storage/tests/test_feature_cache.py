"""Feature batches use the same immutable publication mechanism as desktop datasets."""

from collections.abc import Iterator
from concurrent.futures import CancelledError
from dataclasses import replace
from pathlib import Path

import pytest

from signlab_storage import LocalStore, Source, StorageError
from signlab_storage.feature_cache import FeatureSpec, lookup, publish

HAND = Source(
    "hand.bin",
    "landmarks",
    origin="synthetic",
    permission_id="p1",
    permitted_uses=("training",),
    extraction_version="hands-1",
)


@pytest.fixture
def store(tmp_path: Path) -> LocalStore:
    root = tmp_path / "originals"
    root.mkdir()
    for path in ("hand.bin", "pose.bin"):
        (root / path).write_bytes(path.encode())
    local = LocalStore(tmp_path / "private")
    local.approve("archive", root)
    return local


@pytest.fixture
def spec(store: LocalStore) -> FeatureSpec:
    pose = replace(HAND, relative_path="pose.bin", extraction_version="pose-1")
    registered = store.register("archive", [HAND, pose])
    sources = tuple(item.artifact.id for item in registered)
    return FeatureSpec(sources, "a" * 64, "b" * 64, "c" * 64, "d" * 64, "e" * 64)


def test_registration_pins_cover_new_and_existing_records(store: LocalStore) -> None:
    for status in ("new", "existing"):
        for pins in ({}, {"hand.bin": "a" * 64}):
            with pytest.raises(StorageError, match="changed"):
                store.register("archive", [HAND], expected_sha256=pins)
        preview = store.register("archive", [HAND], dry_run=True)[0]
        assert preview.status == status
        assert store.register(
            "archive", [HAND], expected_sha256={"hand.bin": preview.artifact.sha256}
        ) == [preview]


def test_verified_reuse_and_dependencies(store: LocalStore, spec: FeatureSpec) -> None:
    def unexpected() -> Iterator[bytes]:
        raise AssertionError("Cache hit attempted to regenerate features")
        yield

    assert lookup(store, spec) is None
    original = publish(store, spec, [b"before"])
    assert original.inputs["format"] == "signlab-feature-batch/1"
    assert publish(store, spec, unexpected()) == original
    updated = store.register("archive", [replace(HAND, permission_id="p2")])[0]
    assert updated.status == "duplicate"
    for changed in (
        replace(spec, sources=(updated.artifact.id, spec.sources[1])),
        replace(spec, sources=spec.sources[::-1]),
        replace(spec, plan_sha256="f" * 64),
        replace(spec, code_sha256="f" * 64),
        replace(spec, split_sha256="f" * 64),
        replace(spec, statistics_sha256="f" * 64),
        replace(spec, identity_sha256="f" * 64),
        replace(spec, statistics_sha256=None, split_sha256=None),
    ):
        assert lookup(store, changed) is None
        revised = publish(store, changed, [b"after"])
        assert lookup(store, changed) == revised
        assert revised.version != original.version
    assert lookup(store, spec) == original
    assert store.read(original.output.id) == b"before"


def test_invalid_dependency_rejected_before_processing(
    store: LocalStore, spec: FeatureSpec
) -> None:
    for invalid in (
        replace(spec, sources=()),
        replace(spec, sources=spec.sources * 2),
        replace(spec, sources=("processed-" + "a" * 64,)),
        replace(spec, plan_sha256="x" * 64),
        replace(spec, code_sha256="f" * 40),
        replace(spec, split_sha256=""),
        replace(spec, split_sha256=None),
        replace(spec, statistics_sha256="bad"),
        replace(spec, identity_sha256="bad"),
    ):
        with pytest.raises(StorageError):
            publish(store, invalid, [b"invalid"])


@pytest.mark.parametrize(
    "source",
    [
        replace(HAND, kind="recording"),
        replace(HAND, permission_id=None),
        replace(HAND, permission_id="unknown"),
        replace(HAND, permitted_uses=("extraction",)),
        replace(HAND, origin=None),
        replace(HAND, quality="quarantined"),
        replace(HAND, quality="flagged"),
    ],
)
def test_only_authorized_landmarks(store: LocalStore, source: Source) -> None:
    item = store.register("archive", [source])[0]
    spec = FeatureSpec((item.artifact.id,), "a" * 64, "b" * 64)
    with pytest.raises(StorageError, match="invalid_kind|unauthorized"):
        lookup(store, spec)
    with pytest.raises(StorageError, match="invalid_kind|unauthorized"):
        publish(store, spec, [b"invalid"])


@pytest.mark.parametrize("name", ["hand.bin", "manifest.json", "data"])
def test_damage_blocks_reuse_and_overwrite(
    tmp_path: Path, store: LocalStore, spec: FeatureSpec, name: str
) -> None:
    original = publish(store, spec, [b"intact"])
    folder = tmp_path / "private" / original.version
    target = (tmp_path / "originals" if name == "hand.bin" else folder) / name
    before = target.read_bytes()
    target.write_bytes(before.replace(b"hands-1", b"hands-2") if name == "manifest.json" else b"!")
    with pytest.raises(StorageError, match="changed"):
        lookup(store, spec)
    with pytest.raises(StorageError, match="changed"):
        publish(store, spec, [b"overwrite"])
    target.unlink()
    with pytest.raises(StorageError, match="missing"):
        lookup(store, spec)
    target.write_bytes(before)
    assert lookup(store, spec) == original


def test_interrupted_or_unstable_generation(
    tmp_path: Path, store: LocalStore, spec: FeatureSpec
) -> None:
    source = tmp_path / "originals/pose.bin"
    before = source.read_bytes()

    def cancelled() -> Iterator[bytes]:
        yield b"partial"
        raise CancelledError

    def unstable() -> Iterator[bytes]:
        yield b"result"
        source.write_bytes(b"new source")

    with pytest.raises(CancelledError):
        publish(store, spec, cancelled())
    with pytest.raises(StorageError, match="empty_output"):
        publish(store, spec, [])
    with pytest.raises(StorageError, match="changed"):
        publish(store, spec, unstable())
    source.write_bytes(before)
    assert lookup(store, spec) is None
    assert not list((tmp_path / "private").glob(".stage-*"))
    recovered = publish(store, spec, [b"com", b"plete"])
    assert store.read(recovered.output.id) == b"complete"
