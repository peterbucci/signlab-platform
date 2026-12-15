"""Use synthetic bytes only. Registration must leave every original in place."""

import hashlib
import sys
from pathlib import Path

import pytest

from signlab_storage import LocalStore, Source, StorageError


@pytest.fixture
def archive(tmp_path: Path) -> Path:
    root = tmp_path / "archive"
    root.mkdir()
    (root / "a.mp4").write_bytes(b"clip")
    return root


@pytest.fixture
def store(tmp_path: Path, archive: Path) -> LocalStore:
    local = LocalStore(tmp_path / "private")
    local.approve("archive", archive)
    return local


def test_read_only_registration_and_dry_run(tmp_path: Path, archive: Path) -> None:
    (archive / "raw").mkdir()
    (archive / "raw/b.npy").write_bytes(b"landmarks")
    files = [archive / "a.mp4", archive / "raw/b.npy"]
    sources = [Source("a.mp4", "recording"), Source("raw/b.npy", "landmarks")]
    before = [(f.stat().st_ino, f.stat().st_mtime_ns, f.read_bytes()) for f in files]
    for f in files:
        f.chmod(0o444)
    try:
        output = tmp_path / "private"
        local = LocalStore(output)
        assert not output.exists()
        local.approve("archive", archive)
        preview = local.register("archive", sources, dry_run=True)
        assert [r.status for r in preview] == ["new", "new"]
        for row in preview:
            with pytest.raises(StorageError):
                local.verify(row.artifact.id)
        registered = local.register("archive", sources)
        assert [r.status for r in registered] == ["new", "new"]
        assert [r.artifact.kind for r in registered] == ["recording", "landmarks"]
        for row, (_, _, data) in zip(registered, before, strict=True):
            assert row.artifact.sha256 == hashlib.sha256(data).hexdigest()
            assert row.artifact.size_bytes == len(data)
            assert local.read(row.artifact.id) == data
        assert [(f.stat().st_ino, f.stat().st_mtime_ns, f.read_bytes()) for f in files] == before
        assert set(archive.rglob("*")) == {*files, archive / "raw"}
    finally:
        for f in files:
            f.chmod(0o644)


def test_duplicates_retain_recording_and_permission_ids(store: LocalStore, archive: Path) -> None:
    (archive / "b.mp4").write_bytes(b"clip")
    batch = [
        Source("a.mp4", "recording", permission_id="p1"),
        Source("b.mp4", "recording", permission_id="p1"),
        Source("b.mp4", "recording", permission_id="p2"),
    ]
    rows = store.register("archive", batch)
    assert [r.status for r in rows] == ["new", "duplicate", "duplicate"]
    assert len({r.artifact.id for r in rows}) == 3
    assert len({r.artifact.sha256 for r in rows}) == 1
    assert [store.verify(r.artifact.id).permission_id for r in rows] == ["p1", "p1", "p2"]
    again = store.register("archive", batch)
    assert [r.status for r in again] == ["existing"] * 3
    assert [r.artifact for r in again] == [r.artifact for r in rows]


def test_missing_and_same_size_change(store: LocalStore, archive: Path) -> None:
    batch = [Source("a.mp4", "recording")]
    original = store.register("archive", batch)[0].artifact
    path = archive / "a.mp4"
    path.unlink()
    with pytest.raises(StorageError) as missing:
        store.read(original.id)
    assert missing.value.code == "missing"
    path.write_bytes(b"edit")
    with pytest.raises(StorageError) as changed:
        store.read(original.id)
    assert changed.value.code == "changed"
    updated = store.register("archive", batch)[0].artifact
    assert updated.id != original.id
    assert store.read(updated.id) == b"edit"
    with pytest.raises(StorageError) as stale:
        store.verify(original.id)
    assert stale.value.code == "changed"


def test_remap_rechecks_bytes_before_switching(
    tmp_path: Path, archive: Path, store: LocalStore
) -> None:
    batch = [Source("a.mp4", "recording")]
    first = store.register("archive", batch)[0].artifact
    wrong = tmp_path / "wrong"
    wrong.mkdir()
    (wrong / "a.mp4").write_bytes(b"edit")
    with pytest.raises(StorageError):
        store.remap("archive", wrong)
    assert store.read(first.id) == b"clip"
    moved = archive.rename(tmp_path / "moved")
    store.remap("archive", moved)
    reopened = LocalStore(tmp_path / "private")
    assert reopened.verify(first.id) == first
    assert reopened.register("archive", batch)[0].artifact == first


def test_reject_overlapping_roots(tmp_path: Path, archive: Path) -> None:
    with pytest.raises(StorageError):
        LocalStore(archive / "private").approve("archive", archive)
    assert not (archive / "private").exists()
    with pytest.raises(StorageError):
        LocalStore(tmp_path).approve("archive", archive)


def test_reject_paths_and_unapproved_roots(tmp_path: Path, store: LocalStore) -> None:
    outside = tmp_path / "other.mp4"
    outside.write_bytes(b"private")
    for name in ("../other.mp4", str(outside), "/other.mp4", r"C:\other.mp4", "C:other.mp4"):
        with pytest.raises(StorageError):
            store.register("archive", [Source(name, "recording")])
    with pytest.raises(StorageError):
        store.register("unapproved", [Source("a.mp4", "recording")])
    for name in ("a.mp4", "../other.mp4", str(outside)):
        with pytest.raises(StorageError):
            store.read(name)


def test_recheck_parent_link_on_read(tmp_path: Path, archive: Path, store: LocalStore) -> None:
    nested = archive / "nested"
    nested.mkdir()
    (nested / "a.mp4").write_bytes(b"clip")
    batch = [Source("nested/a.mp4", "recording")]
    first = store.register("archive", batch)[0].artifact
    # Identical bytes outside the approved root must still be refused.
    outside = nested.rename(tmp_path / "outside")
    if sys.platform == "win32":
        # Directory junctions need no administrator or developer-mode privilege.
        import _winapi

        try:
            _winapi.CreateJunction(str(outside), str(nested))
        except PermissionError:
            pytest.skip("Windows sandbox cannot create junctions")
    else:
        nested.symlink_to(outside, target_is_directory=True)
    with pytest.raises(StorageError):
        store.read(first.id)
    with pytest.raises(StorageError):
        store.register("archive", batch, dry_run=True)


def test_changed_location_keeps_historical_ids_on_remap(
    tmp_path: Path, archive: Path, store: LocalStore
) -> None:
    batch = [Source("a.mp4", "recording")]
    original = store.register("archive", batch)[0].artifact
    (archive / "a.mp4").write_bytes(b"replacement")
    replacement = store.register("archive", batch)[0].artifact
    store.remap("archive", archive.rename(tmp_path / "moved"))
    assert store.verify(replacement.id) == replacement
    with pytest.raises(StorageError, match="changed"):
        store.verify(original.id)


def test_reject_redirected_parent(
    monkeypatch: pytest.MonkeyPatch, archive: Path, store: LocalStore
) -> None:
    (archive / "nested").mkdir()
    (archive / "nested/clip").write_bytes(b"same")
    original = store.register("archive", [Source("nested/clip", "recording")])[0].artifact
    monkeypatch.setattr(Path, "is_junction", lambda path: path == archive / "nested")
    with pytest.raises(StorageError, match="unsafe_path"):
        store.verify(original.id)


def test_reject_checkout_and_reapproval(archive: Path, store: LocalStore) -> None:
    with pytest.raises(StorageError):
        LocalStore(Path(__file__).parent / "private").approve("source", archive)
    with pytest.raises(StorageError):
        store.approve("source", Path(__file__).parent)
    other = archive.parent / "other"
    other.mkdir()
    with pytest.raises(StorageError, match="conflict"):
        store.approve("archive", other)
