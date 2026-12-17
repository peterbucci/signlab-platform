"""Exercise the same parent, membership and holdout checks across both import routes."""

import json
from pathlib import Path
from typing import Any

import pytest

from signlab_worker.training import eligibility, paired
from signlab_worker.training.eligibility import audit
from signlab_worker.training.example import write_example
from signlab_worker.training.inputs import Manifest
from signlab_worker.training.paired_replay import Replay
from signlab_worker.training.records import Settings, digest
from signlab_worker.training.runner import train
from signlab_worker.training.splits import SplitReceipt


def reserved(role: str, suffix: str = "a") -> dict[str, str]:
    return {
        "role": role,
        "signer_id": "held-signer-" + suffix,
        "session_id": "held-session-" + suffix,
        "recording_id": "held-parent-" + suffix,
        "sha256": suffix * 64,
    }


@pytest.fixture
def source(tmp_path: Path) -> tuple[Path, dict[str, Any]]:
    path = write_example(tmp_path / "input", "v1")
    data = json.loads(path.read_bytes())
    data.pop("plan")
    data.update(format="signlab-centering-development/1", dataset_id="reviewed", review_id="r1")
    for i, row in enumerate(data["samples"]):
        row.update(
            source_manifest_sha256="d" * 64,
            origin="licensed" if i < 10 else "participant",
            permission_id="reviewed-permission",
            permitted_use="training",
            route="raw-hand",
        )
        if i % 2:
            row.update(route="primary-hand", pose="present")
    paired._save(path, data)
    return path, data


def test_private_receipt_and_both_routes_are_frozen(source: tuple[Path, dict[str, Any]]) -> None:
    path, data = source
    first, crop = data["samples"][:2]
    crop["recording_id"] = first["recording_id"]
    data["reservations"] = [reserved("sealed"), reserved("quarantine", "b")]
    paired._save(path, data)
    root = path.parent.parent / "audit"
    assert paired.compare(path, split="groups-1", output=root, audit_only=True)
    receipt = root / "inputs/split.json"
    raw = receipt.read_bytes()
    protocol = json.loads((root / "protocol.json").read_bytes())
    pin = protocol["audit"]["receipt_sha256"]
    assert pin == digest(receipt)
    split = SplitReceipt.verified(raw, pin)
    assert split == audit(path, split="groups-1").split
    assert dict(split.counts) == {"train": 15, "validation": 5}
    assert dict(split.reservations) == {"quarantine": 1, "sealed": 1}
    assert split.members[0].recording == split.members[1].recording
    assert split.members[0].clip != split.members[1].clip
    assert {m.origin for m in split.members} == {"participant", "licensed"}
    for token in ("held-", "clip-", "signer-", "session-", "recording-", "hello", "r1"):
        assert token.encode() not in raw
    for plan in ("v1", "v2"):
        arm = Manifest.model_validate_json((root / f"inputs/{plan}.json").read_bytes())
        split.require_arm(arm)
    with pytest.raises(ValueError, match="Changed split"):
        SplitReceipt.verified(raw.replace(b'"sealed"', b'"confirmation"'), pin)


@pytest.mark.parametrize("key", ["recording_id", "signer_id", "session_id", "sha256"])
@pytest.mark.parametrize("role", ["detector-tuning", "confirmation", "sealed", "quarantine"])
def test_no_reserved_group_reaches_artifacts(
    source: tuple[Path, dict[str, Any]], key: str, role: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    path, data = source
    data["reservations"] = [reserved(role) | {key: data["samples"][-1][key]}]
    paired._save(path, data)
    monkeypatch.setattr(eligibility, "read_local", lambda *_: pytest.fail("Read a reserved group"))
    with pytest.raises(ValueError, match="reserved"):
        audit(path, split="groups-1")


@pytest.mark.parametrize(
    "problem", ["label", "results", "unknown", "role", "duplicate", "mixed", "alias"]
)
def test_no_qualification_data_or_cross_role_reuse(
    source: tuple[Path, dict[str, Any]], problem: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    path, data = source
    left, right = reserved("detector-tuning"), reserved("sealed", "b")
    if problem in ("label", "results"):
        right[problem] = "sensitive"
    elif problem == "unknown":
        right["session_id"] = "unknown"
    elif problem == "role":
        right["role"] = "unassigned"
    elif problem == "mixed":
        right["signer_id"] = left["signer_id"]
    elif problem == "alias":
        right.update(role=left["role"], recording_id=left["recording_id"])
    else:
        right["sha256"] = left["sha256"]
    data["reservations"] = [left, right]
    paired._save(path, data)
    monkeypatch.setattr(eligibility, "read_local", lambda *_: pytest.fail("Opened an artifact"))
    with pytest.raises(ValueError):
        audit(path, split="groups-1")


@pytest.mark.parametrize("change", ["origin", "session_id", "permission_id", "partition"])
def test_different_derivatives_cannot_change_parent_assignment(
    source: tuple[Path, dict[str, Any]], change: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    path, data = source
    raw, primary = data["samples"][:2]
    primary["recording_id"] = raw["recording_id"]
    primary[change] = {"origin": "participant", "partition": "validation"}.get(change, "other")
    paired._save(path, data)
    monkeypatch.setattr(eligibility, "read_local", lambda *_: pytest.fail("Opened a derivative"))
    with pytest.raises(ValueError, match="Group"):
        audit(path, split="groups-1")


@pytest.mark.parametrize("change", ["swap", "drop", "order", "group", "label", "clip", "dataset"])
def test_models_and_feature_arms_use_one_ordered_inventory(
    source: tuple[Path, dict[str, Any]], change: str
) -> None:
    path, _ = source
    review = audit(path, split="groups-1")
    spec = review.v2.model_dump(mode="json")
    rows = spec["samples"]
    if change == "swap":
        for row in rows:
            row["partition"] = "train" if row["partition"] == "validation" else "validation"
    elif change == "drop":
        rows.pop(0)
    elif change == "order":
        rows.reverse()
    elif change == "group":
        rows[0]["recording_id"] = "another-parent"
    elif change == "label":
        rows[0]["label"] = "yes"
    elif change == "clip":
        rows[0]["artifact_id"] = "redetected"
    else:
        spec["dataset_id"] = "other"
    with pytest.raises(ValueError, match="frozen split"):
        review.split.require_arm(Manifest.model_validate_json(json.dumps(spec)))


def test_different_review_cannot_start_a_fit(
    source: tuple[Path, dict[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    path, data = source
    original = audit(path, split="groups-1").split
    for row in data["samples"]:
        row["partition"] = "train" if row["partition"] == "validation" else "validation"
    paired._save(path, data)
    monkeypatch.setattr(paired, "_launch", lambda *_: pytest.fail("Started training"))
    monkeypatch.setattr(
        eligibility, "read_local", lambda *_: pytest.fail("Opened a changed source")
    )
    output = path.parent.parent / "fit"
    for expected in (None, original):
        with pytest.raises(ValueError, match="reviewed split receipt"):
            paired.compare(path, split="groups-1", output=output, receipt=expected)
    assert not output.exists()


@pytest.mark.parametrize("problem", ["projection", "unreviewed", "membership"])
def test_worker_rechecks_before_loading_a_single_clip(
    source: tuple[Path, dict[str, Any]], problem: str
) -> None:
    path, _ = source
    reviewed = audit(path, split="groups-1")
    projection = path.parent / "projection.json"
    paired._save(projection, reviewed.v1.model_dump())
    expected = digest(projection)
    if problem != "unreviewed":
        metadata = json.loads(projection.read_bytes())
        metadata["samples"].reverse()
        paired._save(projection, metadata)
    output = path.parent.parent / "attempt"
    with pytest.raises(ValueError, match="Changed projection|reviewed development|frozen split"):
        train(
            Settings(preset="dense-459", plan="v1", seed=42, split="groups-1"),
            manifest=projection,
            output=output,
            read=lambda key: pytest.fail("Opened a clip before preflight"),
            cancelled=lambda: False,
            receipt=None if problem == "unreviewed" else reviewed.split,
            expected_projection=expected if problem == "projection" else None,
        )
    assert json.loads((output / "run.json").read_bytes())["failed_stage"] == "inputs"


@pytest.mark.parametrize("role", ["detector-tuning", "sealed", "quarantine", "confirmation"])
def test_replay_honors_all_recorded_reservations(
    source: tuple[Path, dict[str, Any]], role: str
) -> None:
    path, data = source
    row = reserved(role)
    data["reservations"] = [row]
    paired._save(path, data)
    audited = audit(path, split="groups-1")
    packet = Replay.model_construct(purpose="development", diagnostic_sha256=row["sha256"])
    packet._sha256 = "e" * 64
    review = path.parent / "review.json"
    fields = {
        "format": "signlab-centering-replay-review/2",
        "role": "fresh-confirmation",
        "purpose": "development",
        "review_id": "independent",
        "diagnostic_sha256": packet.diagnostic_sha256,
        "sidecar_sha256": packet.sha256,
        **{k: row[k] for k in ("signer_id", "session_id", "recording_id")},
    }
    paired._save(review, fields)
    if role == "confirmation":
        assert paired._review(audited, packet, review) == digest(review)
        paired._save(review, fields | {"signer_id": "other"})
    with pytest.raises(ValueError, match="reserved"):
        paired._review(audited, packet, review)
