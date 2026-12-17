"""Exercise the PopSign training boundary with invented, isolated signer groups."""

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pytest
from signlab_storage import LocalStore

from signlab_worker.desktop_preprocessing import DesktopVersion
from signlab_worker.extraction import popsign_selection
from signlab_worker.extraction.pipeline import publish_index
from signlab_worker.extraction.popsign import CREDIT
from signlab_worker.extraction.streams import FrameStamp, Hand, Kind, Point, Stream, StreamBuilder
from signlab_worker.training import eligibility
from signlab_worker.training.eligibility import audit, read_local
from signlab_worker.training.inputs import LABELS, prepare
from signlab_worker.training.popsign import project

_SPLIT = "popsign-signer-v1"


@dataclass
class Selection:
    root: Path
    splits: dict[str, dict[str, str]]
    sources: dict[str, dict[str, object]]
    opened: list[str]

    def publish(self) -> str:
        version = publish_index(
            LocalStore(self.root / "store"),
            {
                "format": popsign_selection.FORMAT,
                "attribution": CREDIT,
                "purpose": "extraction-only",
                "splits": self.splits,
            },
        )
        (self.root / "selected.receipt").write_text(version, encoding="ascii")
        return version

    def manifest(self) -> Path:
        return project(self.root, self.root.parent / "projection", selection=self.publish())


@pytest.fixture
def selection(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Selection:
    root = tmp_path / "private"
    (root / "store").mkdir(parents=True)
    sample = Selection(root, {"train": {}, "val": {}, "test": {}}, {}, [])
    for signer, split in enumerate(("train", "val"), start=1):
        for label in LABELS:
            index = len(sample.sources) + 1
            record, clip = f"{index:064x}", f"{100 + index:064x}"
            sample.splits[split][record] = clip
            sample.sources[clip] = {
                "label": label,
                "split": split,
                "signer_id": f"participant_{signer:032x}",
                "session_id": None,
                "recording_id": record,
                "sha256": f"{200 + index:064x}",
                "origin": "licensed",
                "permission_id": "popsign-cc-by-4",
                "purpose": "extraction-only",
            }
    sample.splits["test"]["a" * 64] = "b" * 64

    def reopen(_store: LocalStore, ref: str) -> tuple[dict[str, object], dict[Kind, Stream]]:
        assert ref in sample.sources, "Opened a test recording"
        sample.opened.append(ref)
        source = sample.sources[ref]
        hands, pose = StreamBuilder("hands"), StreamBuilder("pose")
        offset = int(ref, 16) / 1000
        for i in range(10):
            stamp = FrameStamp(i, i * 33_000)
            points = tuple(Point(offset + j / 100, 0.3 + i / 100, 0.0) for j in range(21))
            hands.add(stamp, (Hand(points, "right", 0.95),))
            pose.add(stamp, () if source["label"] == "hello" else (Point(0.5, 0.3, 0.0),) * 33)
        return source, {"hands": hands.finish(), "pose": pose.finish()}

    monkeypatch.setattr(popsign_selection, "reopen", reopen)
    return sample


def test_verified_selection_yields_identical_hand_inputs_for_both_arms(
    selection: Selection,
) -> None:
    path = selection.manifest()
    source = json.loads(path.read_bytes())
    version = (selection.root / "selected.receipt").read_text("ascii")
    assert source["dataset_id"] == f"popsign-{version}"
    assert sorted(selection.opened) == sorted(selection.sources)
    assert len(list(path.parent.glob("*.npy"))) == 10
    for row in source["samples"]:
        clip = row["artifact_id"]
        assert row["session_id"] is None
        assert row["source_manifest_sha256"] == clip
        assert row["permitted_use"] == "training"
        assert selection.sources[clip]["purpose"] == "extraction-only"
        assert row["signer_id"] == selection.sources[clip]["signer_id"]
        assert row["recording_id"] == selection.sources[clip]["recording_id"]
    result = audit(path, split=_SPLIT)
    assert result.split.unknown_sessions == 10
    assert result.split.grouping == _SPLIT
    assert dict(result.split.counts) == {"train": 5, "validation": 5}
    assert all(member.origin == "licensed" for member in result.split.members)
    result.split.require_arm(result.v1)
    result.split.require_arm(result.v2)
    moved = tuple(
        s.model_copy(update={"partition": "train" if s.partition == "validation" else "validation"})
        for s in result.v2.samples
    )
    with pytest.raises(ValueError, match="frozen split"):
        result.split.require_arm(result.v2.model_copy(update={"samples": moved}))
    assert result.mode == "development"
    assert result.v1.samples == result.v2.samples
    assert all(row.session_id is None for row in result.v1.samples)
    assert result.groups["session_id"] == set()
    assert len(result.groups["signer_id"]) == 2
    counts = json.loads(json.dumps(result.receipt))
    assert counts["eligible_by_route"] == {"primary-hand": 10}
    assert counts["grouping"]["rule"] == _SPLIT
    assert counts["grouping"]["unknown_session_clips"] == 10
    assert counts["grouping"]["parent_session_links"] == "unknown"
    for split in ("train", "validation"):
        assert counts["eligible_groups"][split]["session_id"] == 0
        assert counts["by_class"]["hello"][split]["eligible_without_pose"] == 1
        assert all(counts["by_class"][label][split]["eligible"] == 1 for label in LABELS)
    plans: tuple[DesktopVersion, DesktopVersion] = ("v1", "v2")
    for plan, manifest in zip(plans, (result.v1, result.v2), strict=True):
        ready = prepare(
            manifest.model_dump_json().encode(),
            plan=plan,
            split=_SPLIT,
            read=lambda key: read_local(path.parent, key),
            check_cancelled=lambda: None,
        )
        for features, targets in (ready.train, ready.validation):
            assert features.shape == (5, 30, 126)
            assert np.isfinite(features).all()
            assert set(targets) == set(range(len(LABELS)))


def test_wrong_selection_is_rejected_before_reading_clips(selection: Selection) -> None:
    selection.publish()
    with pytest.raises(ValueError, match="Selection changed"):
        project(selection.root, selection.root.parent / "projection", selection="f" * 64)
    assert not selection.opened


@pytest.mark.parametrize("overlap", ["recording", "reference"])
def test_sealed_membership_is_checked_without_loading_test_streams(
    selection: Selection, overlap: str
) -> None:
    record, ref = next(iter(selection.splits["train"].items()))
    selection.splits["test"] = {record: "b" * 64} if overlap == "recording" else {"a" * 64: ref}
    with pytest.raises(ValueError, match="Repeated recording"):
        selection.manifest()
    assert not selection.opened


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("origin", "participant"),
        ("permission_id", "different-license"),
        ("session_id", "invented-session"),
        ("purpose", "unreviewed"),
    ],
)
def test_projection_refuses_unreviewed_sources(selection: Selection, key: str, value: str) -> None:
    next(iter(selection.sources.values()))[key] = value
    with pytest.raises(ValueError, match="Unexpected source review"):
        selection.manifest()
    assert not (selection.root.parent / "projection" / "manifest.json").exists()


@pytest.mark.parametrize("field", ["signer_id", "sha256"])
def test_projection_rejects_duplicated_sources_across_splits(
    selection: Selection, field: str
) -> None:
    sources = list(selection.sources.values())
    sources[-1][field] = sources[0][field]
    with pytest.raises(ValueError, match="Signer|Repeated"):
        selection.manifest()


@pytest.mark.parametrize("change", ["label", "origin", "selection", "standard", "signer"])
def test_review_and_null_session_exception_are_specific_to_one_projection(
    selection: Selection, change: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = selection.manifest()
    data = json.loads(path.read_bytes())
    if change == "label":
        first, second = data["samples"][:2]
        first["label"], second["label"] = second["label"], first["label"]
    elif change in {"origin", "signer"}:
        if change == "origin":
            data["samples"][0]["origin"] = "participant"
        else:
            data["samples"][0]["signer_id"] = "unknown"
        version = (selection.root / "selected.receipt").read_text("ascii")
        data["review_id"] = eligibility._hash([version, data["samples"]])
    elif change == "selection":
        data["dataset_id"] = "popsign-" + "f" * 64
    else:
        data.update(format="signlab-centering-development/1", dataset_id="other", split_id="other")
    path.write_bytes(json.dumps(data).encode())
    monkeypatch.setattr(eligibility, "read_local", lambda *_: pytest.fail("Read before review"))
    with pytest.raises(ValueError):
        audit(path, split=data["split_id"])


def test_review_rejects_swapped_partitions(
    selection: Selection, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = selection.manifest()
    data = json.loads(path.read_bytes())
    # Both sides still cover all signs and keep each signer together.
    swap = {"train": "validation", "validation": "train"}
    for row in data["samples"]:
        row["partition"] = swap[row["partition"]]
    path.write_bytes(json.dumps(data).encode())
    monkeypatch.setattr(eligibility, "read_local", lambda *_: pytest.fail("Read before review"))
    with pytest.raises(ValueError, match="PopSign review does not match"):
        audit(path, split=_SPLIT)


def test_popsign_cannot_reuse_a_provider_clip_with_another_artifact(
    selection: Selection, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = selection.manifest()
    data = json.loads(path.read_bytes())
    data["samples"][1]["recording_id"] = data["samples"][0]["recording_id"]
    version = (selection.root / "selected.receipt").read_text("ascii")
    data["review_id"] = eligibility._hash([version, data["samples"]])
    path.write_bytes(json.dumps(data).encode())
    monkeypatch.setattr(eligibility, "read_local", lambda *_: pytest.fail("Read repeated clip"))
    with pytest.raises(ValueError, match="Duplicate PopSign"):
        audit(path, split=_SPLIT)


@pytest.mark.parametrize("partition", ["train", "val"])
def test_every_partition_needs_all_five_signs(selection: Selection, partition: str) -> None:
    first = next(iter(selection.splits[partition].values()))
    selection.sources[first]["label"] = "no"
    with pytest.raises(ValueError, match="five supported classes"):
        audit(selection.manifest(), split=_SPLIT)


def test_standard_training_still_requires_explicit_session_ids(selection: Selection) -> None:
    path = selection.manifest()
    spec = audit(path, split=_SPLIT).v1.model_dump()
    spec.update(format="signlab-desktop-training/1", dataset_id="ordinary", split_id="ordinary")
    with pytest.raises(ValueError, match="Explicit session"):
        prepare(
            json.dumps(spec).encode(),
            plan="v1",
            split="ordinary",
            read=lambda *_: pytest.fail("Opened example without session grouping"),
            check_cancelled=lambda: None,
        )


def test_signer_overlap_cannot_be_hidden_by_a_short_clip(
    selection: Selection, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = selection.manifest()
    data = json.loads(path.read_bytes())
    first, last = data["samples"][0], data["samples"][-1]
    first["signer_id"] = last["signer_id"]
    target = path.parent / (first["artifact_id"] + ".npy")
    np.save(target, np.zeros((9, 21, 3), dtype=np.float32), allow_pickle=False)
    first["sha256"] = hashlib.sha256(target.read_bytes()).hexdigest()
    version = (selection.root / "selected.receipt").read_text("ascii")
    data["review_id"] = eligibility._hash([version, data["samples"]])
    path.write_bytes(json.dumps(data).encode())
    monkeypatch.setattr(eligibility, "read_local", lambda *_: pytest.fail("Filtered before review"))
    with pytest.raises(ValueError, match="Group|overlap"):
        audit(path, split=_SPLIT)
