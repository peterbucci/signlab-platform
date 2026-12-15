"""Version, integrity and publication tests with synthetic data."""

import hashlib
import json
import subprocess
import sys
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from threading import Barrier

import pytest

from signlab_storage import (
    Clip,
    Dataset,
    DatasetSpec,
    LocalStore,
    Source,
    StorageError,
    link,
    lookup,
    publish,
)


@pytest.fixture
def store(tmp_path: Path) -> LocalStore:
    root = tmp_path / "originals"
    root.mkdir()
    for name in ["clip.mp4", "points.npy", "other.npy", "model.bin"]:
        (root / name).write_bytes(name.encode())
    local = LocalStore(tmp_path / "private")
    local.approve("archive", root)
    return local


@pytest.fixture
def spec(store: LocalStore) -> DatasetSpec:
    recording, raw = store.register(
        "archive",
        [
            Source("clip.mp4", "recording", permission_id="p1", permitted_uses=("training",)),
            Source("points.npy", "landmarks", extraction_version="hands-1"),
        ],
    )
    clip = Clip(raw.artifact.id, recording.artifact.id, "c1", "hello", "s1", "t1")
    return DatasetSpec((clip,), "v2", "a" * 40, "b" * 64, "c" * 64)


def test_manifest_and_downstream_links(
    tmp_path: Path, store: LocalStore, spec: DatasetSpec
) -> None:
    published = publish(store, spec, [b"processed"])
    folder = tmp_path / "private" / published.version
    before = (folder / "manifest.json").read_bytes()
    for private in [b"points.npy", b"clip.mp4", b"archive", b"originals", b"relative_path"]:
        assert private not in before
    manifest = json.loads(before)
    inputs = manifest["inputs"]
    assert inputs["format"] == "signlab-dataset/1"
    assert inputs["plan"]["format"] == "signlab-desktop-preprocessing/2"
    assert inputs["sources"][0]["extraction_version"] == "hands-1"
    assert inputs["sources"][1]["permitted_uses"] == ["training"]
    assert inputs["clips"][0]["signer_id"] == "s1"
    assert inputs["clips"][0]["session_id"] == "t1"
    assert published.output.sha256 == hashlib.sha256(b"processed").hexdigest()
    assert published.output.size_bytes == 9
    assert store.read(published.output.id) == b"processed"
    model = store.register("archive", [Source("model.bin", "model")])[0].artifact
    run = link(store, published.version, experiment_id="run-01")
    linked = link(store, published.version, experiment_id="run-01", model_id=model.id)
    assert linked != run
    assert linked == link(store, published.version, experiment_id="run-01", model_id=model.id)
    ref = json.loads((folder.parent / f"link-{linked}.json").read_bytes())
    assert store.read_link(linked) == ref
    assert ref["version"] == published.version
    assert ref["model"]["sha256"] == model.sha256
    (folder.parent / f"link-{linked}.json").write_bytes(b"{}")
    with pytest.raises(StorageError, match="changed"):
        store.read_link(linked)
    assert (folder / "manifest.json").read_bytes() == before
    assert lookup(store, spec) == published


def test_reuse_and_invalidation(tmp_path: Path, store: LocalStore, spec: DatasetSpec) -> None:
    def unexpected() -> Iterator[bytes]:
        raise AssertionError("A hit must not run preprocessing")
        yield

    original = publish(store, spec, [b"old"])
    assert publish(store, spec, unexpected()) == original
    clip = spec.clips[0]
    other = store.register("archive", [Source("other.npy", "landmarks")])[0].artifact
    versions = {original.version}
    for changed in (
        replace(spec, plan="v1"),
        replace(spec, code_sha="d" * 40),
        replace(spec, split_sha256="e" * 64),
        replace(spec, statistics_sha256="f" * 64),
        replace(spec, split_sha256=None, statistics_sha256=None),
        replace(spec, clips=(replace(clip, label="other"),)),
        replace(spec, clips=(replace(clip, signer_id="s2"),)),
        replace(spec, clips=(replace(clip, session_id="t2"),)),
        replace(spec, clips=(replace(clip, landmarks_id=other.id),)),
    ):
        assert lookup(store, changed) is None
        current = publish(store, changed, [b"new"])
        assert current.version not in versions
        versions.add(current.version)
        assert lookup(store, changed) == current
    store.remap("archive", (tmp_path / "originals").rename(tmp_path / "relocated"))
    assert lookup(LocalStore(tmp_path / "private"), spec) == original
    assert store.read(original.output.id) == b"old"


def test_unpaired_landmarks_and_unknown_metadata(store: LocalStore, spec: DatasetSpec) -> None:
    raw = spec.clips[0].landmarks_id
    unpaired = DatasetSpec((Clip(raw),), "v2", spec.code_sha)
    dataset = publish(store, unpaired, [b"features"])
    assert dataset.inputs["clips"] == [
        {
            "landmarks_id": raw,
            "recording_id": None,
            "clip_id": None,
            "label": None,
            "signer_id": None,
            "session_id": None,
        }
    ]
    assert dataset.inputs["split_sha256"] is None
    assert dataset.inputs["statistics_sha256"] is None
    for bad in (
        replace(unpaired, clips=(Clip(dataset.output.id),)),
        replace(unpaired, clips=(Clip(raw, recording_id=raw),)),
        replace(unpaired, clips=(Clip(raw, signer_id="../invalid"),)),
        replace(unpaired, code_sha="unknown"),
        replace(unpaired, split_sha256="bad"),
    ):
        with pytest.raises(StorageError):
            publish(store, bad, [b"wrong"])


def test_interrupted_generation_and_retry(
    tmp_path: Path, store: LocalStore, spec: DatasetSpec
) -> None:
    old = publish(store, replace(spec, plan="v1"), [b"ok"])

    def failed() -> Iterator[bytes]:
        yield b"partial"
        assert lookup(store, spec) is None
        raise OSError("interrupted")

    with pytest.raises(StorageError, match="io_error"):
        publish(store, spec, failed())
    with pytest.raises(StorageError, match="empty_output"):
        publish(store, spec, [])
    assert lookup(store, spec) is None
    assert not list((tmp_path / "private").glob(".stage-*"))
    assert store.read(old.output.id) == b"ok"
    recovered = publish(store, spec, [b"complete"])
    assert store.read(recovered.output.id) == b"complete"


def test_abandoned_stage_is_invisible_after_process_exit(
    tmp_path: Path, store: LocalStore, spec: DatasetSpec
) -> None:
    # A hard exit bypasses Python cleanup, unlike the failed generator test.
    script = """
import os, sys
from pathlib import Path
from signlab_storage import Clip, DatasetSpec, LocalStore, publish
def interrupted():
    yield b'partial' * 8192
    os._exit(23)
store = LocalStore(Path(sys.argv[1]))
spec = DatasetSpec((Clip(sys.argv[2]),), 'v2', 'a' * 40)
publish(store, spec, interrupted())
"""
    folder = tmp_path / "private"
    raw = spec.clips[0].landmarks_id
    result = subprocess.run(
        [sys.executable, "-B", "-c", script, folder, raw],
        cwd=Path(__file__).resolve().parents[1] / "src",
        check=False,
        timeout=20,
    )
    assert result.returncode == 23
    abandoned = next(folder.glob(".stage-*"))
    assert (abandoned / "data").stat().st_size > 0
    request = DatasetSpec((Clip(raw),), "v2", "a" * 40)
    assert lookup(store, request) is None
    recovered = publish(store, request, [b"recovered"])
    assert store.read(recovered.output.id) == b"recovered"


def test_changed_during_processing(tmp_path: Path, store: LocalStore, spec: DatasetSpec) -> None:
    raw = tmp_path / "originals/points.npy"
    before = raw.read_bytes()

    def changed() -> Iterator[bytes]:
        yield b"result"
        raw.write_bytes(b"different")

    with pytest.raises(StorageError, match="changed"):
        publish(store, spec, changed())
    raw.write_bytes(before)
    assert lookup(store, spec) is None


@pytest.mark.parametrize("damaged", ["data", "manifest.json", "source"])
def test_fail_closed_on_damaged_cache(
    tmp_path: Path, store: LocalStore, spec: DatasetSpec, damaged: str
) -> None:
    original = publish(store, spec, [b"result"])
    folder = tmp_path / "private" / original.version
    target = tmp_path / "originals/points.npy" if damaged == "source" else folder / damaged
    before = target.read_bytes()
    if damaged == "manifest.json":
        damaged_bytes = before.replace(b'"hello"', b'"other"')
    else:
        damaged_bytes = b"!" * len(before)
    target.write_bytes(damaged_bytes)
    with pytest.raises(StorageError, match="changed"):
        lookup(store, spec)
    with pytest.raises(StorageError, match="changed"):
        publish(store, spec, [b"overwrite"])
    assert target.read_bytes() == damaged_bytes
    target.unlink()
    with pytest.raises(StorageError, match="missing"):
        lookup(store, spec)
    target.write_bytes(before)
    assert lookup(store, spec) == original


def test_two_publishers_one_complete_version(tmp_path: Path, spec: DatasetSpec) -> None:
    barrier = Barrier(2, timeout=10)

    def writer(value: bytes) -> Dataset:
        local = LocalStore(tmp_path / "private")

        def chunks() -> Iterator[bytes]:
            yield value
            barrier.wait()
            yield value

        return publish(local, spec, chunks())

    with ThreadPoolExecutor(2) as workers:
        first, second = workers.map(writer, (b"A", b"B"))
    assert first == second
    store = LocalStore(tmp_path / "private")
    assert store.read(first.output.id) in (b"AA", b"BB")
    assert lookup(store, spec) == first
    assert [p.name for p in (tmp_path / "private").iterdir() if p.is_dir()] == [first.version]
