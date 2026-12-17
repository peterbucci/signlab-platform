"""Only invented observations and permission IDs are used in these intake tests."""

import hashlib
import json
from pathlib import Path
from typing import Any, Literal

import numpy as np
import pytest
from numpy.typing import NDArray

from signlab_worker.training import eligibility
from signlab_worker.training.eligibility import audit, read_local
from signlab_worker.training.example import write_example
from signlab_worker.training.inputs import Manifest


@pytest.fixture
def source(tmp_path: Path) -> tuple[Path, dict[str, Any]]:
    path = write_example(tmp_path / "input", "v1")
    data = json.loads(path.read_bytes())
    data.pop("plan")
    data.update(format="signlab-centering-development/1", dataset_id="fixture-v1", review_id="r1")
    for index, row in enumerate(data["samples"]):
        row.update(
            source_manifest_sha256="a" * 64,
            origin="licensed",
            permission_id="permit-1",
            permitted_use="training",
            route="raw-hand",
        )
        if index % 2 == 0:
            row.update(
                route="primary-hand",
                origin="participant",
                pose="missing",
                source_manifest_sha256="b" * 64,
            )
    return path, data


def replace(path: Path, sample: dict[str, Any], points: NDArray[np.float32]) -> None:
    target = path.parent / (sample["artifact_id"] + ".npy")
    np.save(target, points, allow_pickle=False)
    sample["sha256"] = hashlib.sha256(target.read_bytes()).hexdigest()


@pytest.mark.parametrize("plan", ["v1", "v2"])
def test_only_the_generated_example_bypasses_review(
    tmp_path: Path, plan: Literal["v1", "v2"]
) -> None:
    path = write_example(tmp_path / "source", plan)
    result = audit(path, split="groups-1")
    assert result.mode == "synthetic"
    assert result.v1.samples == result.v2.samples
    assert result.v1.plan.endswith("/1") and result.v2.plan.endswith("/2")
    forged = json.loads(path.read_bytes())
    forged["samples"][0]["session_id"] = "different"
    path.write_bytes(json.dumps(forged).encode())
    with pytest.raises(ValueError, match="fixture"):
        audit(path, split="groups-1")


def test_one_eligibility_decision_with_or_without_pose(source: tuple[Path, dict[str, Any]]) -> None:
    path, data = source
    short = data["samples"][5]
    replace(path, short, np.ones((9, 21, 3), dtype=np.float32))
    path.write_bytes(json.dumps(data).encode())
    result = audit(path, split="groups-1")
    assert result.mode == "development"
    assert result.split.members[5].exclusion == "too-short"
    assert dict(result.split.counts) == {"train": 14, "validation": 5, "too-short": 1}
    assert result.v1.samples == result.v2.samples
    assert Manifest.model_validate_json(result.v2.model_dump_json()) == result.v2
    assert [s.artifact_id for s in result.v1.samples] == [
        s["artifact_id"] for s in data["samples"] if s is not short
    ]
    assert result.groups["recording_id"] == {s["recording_id"] for s in data["samples"]}
    assert "pose" not in result.v1.samples[0].model_dump()
    assert result.receipt == audit(path, split="groups-1").receipt
    encoded = json.dumps(result.receipt, allow_nan=False)
    assert all(v not in encoded for v in ["signer-0", "clip-1", "session-1", "recording-1"])
    receipt = json.loads(encoded)
    assert receipt["source_sha256"] == hashlib.sha256(path.read_bytes()).hexdigest()
    assert receipt["by_class"]["hello"]["train"] == {
        "total": 3,
        "eligible": 2,
        "too_short": 1,
        "eligible_without_pose": 2,
    }
    assert receipt["eligible_by_route"] == {"raw-hand": 9, "primary-hand": 10}
    assert receipt["eligible_by_origin"] == {"licensed": 9, "participant": 10}
    assert receipt["eligible_groups"]["validation"] == {
        "signer_id": 1,
        "session_id": 1,
        "recording_id": 5,
    }


@pytest.mark.parametrize("field", ["signer_id", "session_id", "recording_id", "sha256"])
def test_cannot_hide_overlap_by_excluding_a_short_clip(
    source: tuple[Path, dict[str, Any]], field: str
) -> None:
    path, data = source
    short, validation = data["samples"][0], data["samples"][-1]
    replace(path, short, np.ones((9, 21, 3), dtype=np.float32))
    validation[field] = short[field]
    path.write_bytes(json.dumps(data).encode())
    with pytest.raises(ValueError, match="Group|Duplicate"):
        audit(path, split="groups-1")


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("partition", "sealed"),
        ("partition", "unassigned"),
        ("signer_id", "unknown"),
        ("origin", "quarantine"),
        ("permitted_use", "evaluation"),
        ("permission_id", None),
        ("permission_id", "UNKNOWN"),
        ("source_manifest_sha256", "invalid"),
        ("pose", "present"),
        ("route", "feedback"),
    ],
)
def test_review_before_reading_artifacts(
    source: tuple[Path, dict[str, Any]], field: str, value: object, monkeypatch: pytest.MonkeyPatch
) -> None:
    path, data = source
    data["samples"][-1][field] = value
    path.write_bytes(json.dumps(data).encode())
    monkeypatch.setattr(eligibility, "read_local", lambda *_: pytest.fail("Read before approval"))
    with pytest.raises(ValueError):
        audit(path, split="groups-1")


@pytest.mark.parametrize("problem", ["digest", "nan", "duplicate", "empty-class"])
def test_fail_closed_for_bad_or_insufficient_data(
    source: tuple[Path, dict[str, Any]], problem: str
) -> None:
    path, data = source
    first, last = data["samples"][0], data["samples"][-1]
    short = np.zeros((9, 21, 3), dtype=np.float32)
    if problem == "digest":
        first["sha256"] = "0" * 64
    elif problem == "nan":
        short[0, 0, 0] = np.nan
        replace(path, first, short)
    elif problem == "duplicate":
        replace(path, first, short)
        replace(path, last, np.asfortranarray(short))
        assert first["sha256"] != last["sha256"]
    else:
        replace(path, last, short)
    path.write_bytes(json.dumps(data).encode())
    with pytest.raises(ValueError):
        audit(path, split="groups-1")


def test_rejects_non_object_manifest(tmp_path: Path) -> None:
    source = tmp_path / "manifest.json"
    source.write_bytes(b"[]")
    with pytest.raises(ValueError):
        audit(source, split="groups-1")


def test_rejects_paths_as_ids(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        read_local(tmp_path, "../outside")


def test_rejects_ambiguous_permissions(source: tuple[Path, dict[str, Any]]) -> None:
    path, data = source
    raw = json.dumps(data).replace(
        '"permitted_use":', '"permitted_use":"evaluation","permitted_use":', 1
    )
    path.write_bytes(raw.encode())
    with pytest.raises(ValueError, match="Duplicate metadata"):
        audit(path, split="groups-1")
