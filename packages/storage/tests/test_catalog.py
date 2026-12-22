from pathlib import Path

import pytest

from signlab_storage import Clip, DatasetSpec, LocalStore, Source, StorageError, publish
from signlab_storage.indexing import inspect_version


def test_only_verified_provider_ids_cross_boundary(tmp_path: Path) -> None:
    root = tmp_path / "fixture"
    root.mkdir()
    (root / "private-name.npy").write_bytes(b"synthetic")
    store = LocalStore(tmp_path / "catalog")
    store.approve("expected", root)
    item = store.register("expected", [Source("private-name.npy", "landmarks")])[0].artifact
    data = publish(store, DatasetSpec((Clip(item.id),), "v1", "a" * 40), [b"output"])
    result = inspect_version(store, data.version)
    assert result["states"] == {item.id: "verified", data.output.id: "verified"}
    assert "private-name" not in str(result) and "relative_path" not in str(result)
    (root / "private-name.npy").write_bytes(b"changed")
    assert inspect_version(store, data.version)["states"][item.id] == "incompatible"
    root.rename(tmp_path / "other")
    assert inspect_version(store, data.version)["states"][item.id] == "missing"
    with pytest.raises(StorageError, match="invalid_id"):
        inspect_version(store, "../invalid")
    with pytest.raises(StorageError, match="missing_manifest"):
        inspect_version(LocalStore(tmp_path / "unrelated"), data.version)
