"""Exercise the worker's raw-input boundary without importing a training runtime."""

import hashlib
import io
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from signlab_worker.desktop_preprocessing import DesktopVersion, preprocess_desktop
from signlab_worker.training.example import write_example
from signlab_worker.training.inputs import Prepared, prepare

Manifest = dict[str, Any]


@pytest.fixture
def manifest(tmp_path: Path) -> Manifest:
    path = write_example(tmp_path / "source", "v2")
    result: Manifest = json.loads(path.read_bytes())
    return result


def no_reads(artifact_id: str) -> bytes:
    pytest.fail("Invalid metadata must be rejected before the first artifact read")


def test_duplicate_partition_key_is_not_an_override(manifest: Manifest) -> None:
    raw = json.dumps(manifest).replace('"partition":', '"partition":"sealed","partition":', 1)
    with pytest.raises(ValueError, match="Duplicate metadata"):
        prepare(
            raw.encode(), plan="v2", split="groups-1", read=no_reads, check_cancelled=lambda: None
        )


def load(
    metadata: Manifest, read: Callable[[str], bytes] = no_reads, plan: DesktopVersion = "v2"
) -> Prepared:
    return prepare(
        json.dumps(metadata).encode(),
        plan=plan,
        split="groups-1",
        read=read,
        check_cancelled=lambda: None,
    )


@pytest.mark.parametrize("plan", ["v1", "v2"])
def test_uses_shared_transform_and_checkpoint_label_order(
    tmp_path: Path, plan: DesktopVersion
) -> None:
    path = write_example(tmp_path / "fixture", plan)
    metadata = json.loads(path.read_bytes())

    def read(artifact_id: str) -> bytes:
        return (path.parent / f"{artifact_id}.npy").read_bytes()

    result = load(metadata, read, plan)
    assert result.dataset_id == metadata["dataset_id"]
    labels = ["hello", "no", "please", "thank you", "yes"]
    for name, (features, targets) in (("train", result.train), ("validation", result.validation)):
        samples = [s for s in metadata["samples"] if s["partition"] == name]
        assert features.shape == (len(samples), 30, 126)
        assert features.dtype == np.float32
        assert targets.tolist() == [labels.index(s["label"]) for s in samples]
        for sample, tensor in zip(samples, features, strict=True):
            raw = np.load(io.BytesIO(read(sample["artifact_id"])), allow_pickle=False)
            np.testing.assert_array_equal(tensor, preprocess_desktop(raw, version=plan))


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("format", "signlab-desktop-training/2"),
        ("plan", "signlab-desktop-preprocessing/1"),
        ("split_id", "other-split"),
        ("purpose", "sealed"),
        ("label_order", ["no", "hello", "please", "thank you", "yes"]),
        ("unrecognized_setting", True),
    ],
)
def test_incompatible_request_never_reads_artifacts(
    manifest: Manifest, field: str, value: object
) -> None:
    manifest[field] = value
    with pytest.raises(ValueError):
        load(manifest)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("partition", "test"),
        ("partition", "sealed"),
        ("label", "idle"),
        ("artifact_id", "../a"),
        ("signer_id", "Unknown"),
        ("session_id", "unassigned"),
        ("recording_id", "NONE"),
        ("artifact_id", "missing"),
    ],
)
def test_preflights_even_the_last_row(manifest: Manifest, field: str, value: str) -> None:
    manifest["samples"][-1][field] = value
    with pytest.raises(ValueError):
        load(manifest)


@pytest.mark.parametrize(
    "field", ["signer_id", "session_id", "recording_id", "artifact_id", "sha256"]
)
def test_rejects_leakage_between_partitions(manifest: Manifest, field: str) -> None:
    samples = manifest["samples"]
    train = next(s for s in samples if s["partition"] == "train")
    validation = next(s for s in samples if s["partition"] == "validation")
    validation[field] = train[field]
    with pytest.raises(ValueError):
        load(manifest)


def test_reencoding_the_same_clip_cannot_evade_duplicate_checks(
    manifest: Manifest, tmp_path: Path
) -> None:
    root = tmp_path / "source"
    train = next(s for s in manifest["samples"] if s["partition"] == "train")
    validation = next(s for s in manifest["samples"] if s["partition"] == "validation")
    clip = np.load(root / f"{train['artifact_id']}.npy", allow_pickle=False)
    duplicate = root / f"{validation['artifact_id']}.npy"
    np.save(duplicate, np.asfortranarray(clip), allow_pickle=False)
    validation["sha256"] = hashlib.sha256(duplicate.read_bytes()).hexdigest()
    assert validation["sha256"] != train["sha256"]
    with pytest.raises(ValueError, match="Duplicate observations"):
        load(manifest, lambda key: (root / f"{key}.npy").read_bytes())


def test_each_partition_requires_every_label(manifest: Manifest) -> None:
    manifest["samples"] = [
        s for s in manifest["samples"] if s["partition"] != "validation" or s["label"] != "no"
    ]
    with pytest.raises(ValueError):
        load(manifest)


@pytest.mark.parametrize("problem", ["wrong_digest", "truncated", "concatenated"])
def test_requires_one_complete_verified_file(
    manifest: Manifest, tmp_path: Path, problem: str
) -> None:
    first = manifest["samples"][0]
    path = tmp_path / "source" / f"{first['artifact_id']}.npy"
    if problem == "wrong_digest":
        first["sha256"] = "0" * 64
    else:
        raw = path.read_bytes()
        path.write_bytes(raw[:-1] if problem == "truncated" else raw + raw)
        first["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    with pytest.raises(ValueError):
        load(manifest, lambda key: (tmp_path / "source" / f"{key}.npy").read_bytes())


@pytest.mark.parametrize(
    "raw",
    [
        np.zeros((9, 21, 3), dtype=np.float32),
        np.zeros((10, 21, 3), dtype=np.float64),
        np.full((10, 21, 3), np.nan, dtype=np.float32),
        np.zeros((30, 126), dtype=np.float32),
        np.zeros((64, 126), dtype=np.float32),
    ],
)
def test_correct_digest_cannot_bypass_shape_and_type_checks(
    manifest: Manifest, tmp_path: Path, raw: np.typing.NDArray[np.floating[Any]]
) -> None:
    first = manifest["samples"][0]
    path = tmp_path / "source" / f"{first['artifact_id']}.npy"
    np.save(path, raw, allow_pickle=False)
    first["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    with pytest.raises(ValueError):
        load(manifest, lambda key: (tmp_path / "source" / f"{key}.npy").read_bytes())
