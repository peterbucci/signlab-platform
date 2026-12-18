"""Use generated clip and split receipts. No real recordings or detector needed."""

import json
from pathlib import Path

import pytest
from signlab_storage import LocalStore, StorageError

from signlab_worker.extraction.pipeline import publish_index, read_index
from signlab_worker.extraction.popsign import CREDIT
from signlab_worker.extraction.popsign_clip import reopen
from signlab_worker.extraction.popsign_selection import FORMAT
from signlab_worker.extraction.streams import STREAM_SCHEMA, FrameStamp, Hand, Point, StreamBuilder
from signlab_worker.extraction.views import primary_hand
from signlab_worker.landmark_study import source
from signlab_worker.training.eligibility import audit
from signlab_worker.training.inputs import LABELS, Manifest
from signlab_worker.training.popsign import project


def _clip(store: LocalStore, i: int, signer: int, split: str, label: str) -> tuple[str, str]:
    recording = f"{i:064x}"
    parent = {
        "recording_id": recording,
        "sha256": f"{i + 100:064x}",
        "archive_sha256": "c" * 64,
        "size_bytes": 20,
        "signer_id": f"participant_{signer:032x}",
        "session_id": None,
        "label": label,
        "split": split,
        "permission_id": "popsign-cc-by-4",
        "purpose": "extraction-only",
        "origin": "licensed",
    }
    hands, pose = StreamBuilder("hands"), StreamBuilder("pose")
    for frame in range(10):
        stamp = FrameStamp(frame, frame * 33_000)
        point = Point(i / 20, frame / 20, 0.0)
        hands.add(stamp, (Hand((point,) * 21),))
        pose.add(stamp, (point,) * 33)
    refs = {}
    for stream in (hands.finish(), pose.finish()):
        info: dict[str, object] = {
            "format": "signlab-popsign-stream/1",
            "schema": STREAM_SCHEMA,
            "source": parent,
            "task": {"kind": stream.kind},
            "decoder": "synthetic",
        }
        refs[stream.kind] = store.commit(info, [stream.to_bytes()]).version
    version = publish_index(
        store, {"format": "signlab-popsign-clip/1", "source": parent, "streams": refs}
    )
    return recording, version


@pytest.fixture(scope="module")
def cohort(tmp_path_factory: pytest.TempPathFactory) -> Path:
    root = tmp_path_factory.mktemp("landmarks")
    (root / "store").mkdir()
    store = LocalStore(root / "store")
    # The test reference is deliberately unresolvable. No provider test stream may be read.
    groups = {"test": {"a" * 64: "b" * 64}}
    for signer, split in enumerate(("train", "val")):
        groups[split] = dict(
            _clip(store, signer * len(LABELS) + i, signer, split, label)
            for i, label in enumerate(LABELS, start=1)
        )
    selection = publish_index(
        store,
        {"format": FORMAT, "attribution": CREDIT, "purpose": "extraction-only", "splits": groups},
    )
    (root / "selected.receipt").write_text(selection, encoding="ascii")
    manifest = project(root, root / "input", selection=selection)
    receipt = audit(manifest, split="popsign-signer-v1").split
    (root / "split.json").write_bytes(receipt.canonical())
    return root


@pytest.fixture
def arm(cohort: Path, monkeypatch: pytest.MonkeyPatch) -> Manifest:
    manifest, pin = cohort / "input/manifest.json", cohort / "split.json"
    receipt = audit(manifest, split="popsign-signer-v1").split
    monkeypatch.setattr(source, "SPLIT_SHA256", receipt.sha256)
    monkeypatch.setattr(source, "MEMBERSHIP_SHA256", receipt.eligible_sha256)
    return source.reviewed(manifest, pin, receipt.sha256)


def test_reopen_in_reviewed_order_without_held_out_inputs(cohort: Path, arm: Manifest) -> None:
    for i, (hands, pose) in enumerate(source.clips(cohort, arm), start=1):
        assert hands.kind == "hands"
        assert pose.frames[0].pose[0].x == i / 20
    assert i == len(arm.samples)


def test_unapproved_receipt_cannot_authorize_streams(cohort: Path) -> None:
    manifest = cohort / "input/manifest.json"
    other = audit(manifest, split="popsign-signer-v1").split
    with pytest.raises(ValueError, match="reviewed #99"):
        source.reviewed(manifest, cohort / "split.json", other.sha256)


def test_changed_training_permission_invalidates_original_review(
    tmp_path: Path, cohort: Path, arm: Manifest
) -> None:
    data = json.loads((cohort / "input/manifest.json").read_bytes())
    assert data["dataset_id"] == arm.dataset_id
    data["samples"][0]["permitted_use"] = "extraction-only"
    altered = tmp_path / "changed.json"
    altered.write_text(json.dumps(data, sort_keys=True, separators=(",", ":")), encoding="utf-8")
    with pytest.raises(ValueError, match="reviewed split"):
        source.reviewed(altered, cohort / "split.json", source.SPLIT_SHA256)


def test_reordered_rows_rejected_before_opening_inputs(tmp_path: Path, arm: Manifest) -> None:
    changed = arm.model_copy(update={"samples": tuple(reversed(arm.samples))})
    with pytest.raises(ValueError, match="projection"):
        next(source.clips(tmp_path, changed))


@pytest.mark.parametrize("change", ["test", "split"])
def test_reject_relinked_selection(
    cohort: Path, arm: Manifest, monkeypatch: pytest.MonkeyPatch, change: str
) -> None:
    selection = (cohort / "selected.receipt").read_text("ascii")
    index = read_index(LocalStore(cohort / "store"), selection, FORMAT)
    groups = index["splits"]
    assert isinstance(groups, dict)
    groups["test" if change == "test" else "val"] = groups["train"]
    monkeypatch.setattr(source, "read_index", lambda *_: index)
    with pytest.raises(ValueError, match="membership"):
        next(source.clips(cohort, arm))


def test_changed_hand_bytes_or_swapped_pose_refused(
    cohort: Path, arm: Manifest, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = LocalStore(cohort / "store")
    first, second = arm.samples[:2]
    _, other = reopen(store, second.artifact_id)
    with monkeypatch.context() as patch:
        altered = primary_hand(other["hands"])
        patch.setattr(source, "primary_hand", lambda _: altered)
        with pytest.raises(ValueError, match="Primary hand"):
            next(source.clips(cohort, arm))

    # Substitute the pose reference only, leaving hand bytes and timeline untouched.
    schema = "signlab-popsign-clip/1"
    data = read_index(store, first.artifact_id, schema)
    refs = data["streams"]
    other_refs = read_index(store, second.artifact_id, schema)["streams"]
    assert isinstance(refs, dict) and isinstance(other_refs, dict)
    refs["pose"] = other_refs["pose"]
    swapped = publish_index(store, data)
    monkeypatch.setattr(source, "reopen", lambda store, _: reopen(store, swapped))
    with pytest.raises(StorageError, match="invalid_source"):
        next(source.clips(cohort, arm))
