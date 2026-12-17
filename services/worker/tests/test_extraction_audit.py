"""Read-only feasibility checks over wholly generated source bytes."""

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from signlab_storage import LocalStore, Source

from signlab_worker.extraction.audit import (
    EXPECTED,
    Clip,
    Inventory,
    Measurement,
    audit,
    check_authorized,
    parse_inventory,
)


def inventory(*clips: Clip) -> Inventory:
    return Inventory(
        format="signlab-extraction-inventory/1",
        purpose="synthetic",
        review_id="review-private",
        clips=clips,
    )


def register(root: Path, *contents: bytes) -> tuple[LocalStore, list[Clip]]:
    directory, storage = root / "recordings", root / "private"
    directory.mkdir()
    store = LocalStore(storage)
    store.approve("test", directory)
    sources = []
    for i, content in enumerate(contents):
        path = directory / f"private-{i}.mp4"
        path.write_bytes(content)
        sources.append(
            Source(
                path.name,
                "recording",
                origin="synthetic",
                permission_id="approval-private",
                permitted_uses=("extraction",),
            )
        )
    return store, [
        Clip(
            recording_id=entry.artifact.id,
            label="hello",
            signer_id="signer-private",
            session_id="session-private",
            permission_id="approval-private",
            authorized=True,
        )
        for entry in store.register("test", sources)
    ]


def test_read_only_inventory_with_pending_coverage(tmp_path: Path) -> None:
    store, clips = register(tmp_path, b"one", b"two", b"three", b"four", b"five", b"six")
    spec = inventory(
        *(
            c.model_copy(update={"label": label})
            for c, label in zip(clips[:5], EXPECTED, strict=True)
        ),
        clips[5],
    )
    raw = spec.model_dump_json().encode()
    assert parse_inventory(raw) == spec
    assert parse_inventory(b"\xef\xbb\xbf" + raw) == spec

    def snapshot() -> dict[Path, int]:
        return {p: p.stat().st_mtime_ns for p in tmp_path.rglob("*")}

    before = snapshot()
    checked = audit(store, spec)
    assert checked.sample() == spec.clips[:5]
    assert set(checked.sample(2)) == set(spec.clips)
    with pytest.raises(ValueError):
        checked.sample(0)
    report: dict[str, Any] = checked.report()
    assert snapshot() == before
    assert report["total"]["expected"] == 310
    assert report["total"]["eligible"] == 6
    assert report["total"]["decode_checked"] == 0
    assert report["total"]["decodable"] is None
    assert report["total"]["coverage"] is None
    assert report["total"]["estimate"]["size_bytes"] is None
    assert report["by_sign"]["hello"]["found_minus_expected"] == -58
    serialized = json.dumps(report)
    assert "private" not in serialized and all(c.recording_id not in serialized for c in clips)


def test_exclude_unverified_unknown_and_duplicate_sources(tmp_path: Path) -> None:
    store, clips = register(tmp_path, b"a", b"a", b"b", b"c", b"d", b"e", b"f")
    (tmp_path / "recordings/private-5.mp4").write_bytes(b"changed")
    (tmp_path / "recordings/private-6.mp4").unlink()
    clips[2] = clips[2].model_copy(update={"signer_id": "unknown"})
    clips[3] = clips[3].model_copy(update={"permission_id": "unrelated"})
    clips[4] = clips[4].model_copy(update={"authorized": False})
    checked = audit(store, inventory(*clips))
    assert checked.eligible == (clips[0],)
    result: dict[str, Any] = checked.report()
    sign = result["by_sign"]["hello"]
    assert (sign["listed"], sign["found"], sign["unique"]) == (7, 5, 4)
    assert (sign["authorized"], sign["eligible"], sign["unknown_signer"]) == (3, 1, 1)
    assert sign["exclusions"] == {
        "changed": 1,
        "missing": 1,
        "duplicate": 1,
        "permission": 2,
        "missing_groups": 1,
    }
    with pytest.raises(ValueError):
        checked.report({clips[2].recording_id: Measurement(False, 0, 0, {}, failed=True)})


def test_authorization_is_exact_and_rechecked(tmp_path: Path) -> None:
    store, (clip,) = register(tmp_path, b"synthetic")
    artifact = store.verify(clip.recording_id)
    assert check_authorized(artifact, clip, "synthetic")
    assert not check_authorized(artifact, clip, "development")
    assert check_authorized(replace(artifact, origin="licensed"), clip, "development")
    assert not check_authorized(replace(artifact, origin="licensed"), clip, "sealed")
    for changed in (
        replace(artifact, permitted_uses=("training",)),
        replace(artifact, permitted_uses=None),
        replace(artifact, origin=None),
        replace(artifact, permission_id=None),
        replace(artifact, kind="landmarks"),
        replace(artifact, id="0" * 64),
    ):
        assert not check_authorized(changed, clip, "synthetic")
    with pytest.raises(ValueError):
        audit(store, inventory(clip, clip))
    with pytest.raises(ValueError):
        audit(store, inventory(clip).model_copy(update={"review_id": "unknown"}))


def test_permissions_do_not_transfer_across_identical_files(tmp_path: Path) -> None:
    store, (first, second) = register(tmp_path, b"a", b"a")
    denied = first.model_copy(update={"authorized": False})
    assert audit(store, inventory(denied, second)).eligible == (second,)
    for field, other in (("signer_id", "other"), ("label", "no"), ("session_id", "other")):
        changed = second.model_copy(update={field: other})
        checked = audit(store, inventory(first, changed))
        assert not checked.eligible
        report: dict[str, Any] = checked.report()
        assert report["total"]["exclusions"] == {"conflicting_metadata": 2}


@pytest.mark.parametrize(
    "field",
    [
        '"purpose":"sealed"',
        '"purpose":"development","purpose":"synthetic"',
        '"purpose":"synthetic","filename":"private.mp4"',
    ],
)
def test_reject_ambiguous_inventory(field: str) -> None:
    raw = inventory().model_dump_json().replace('"purpose":"synthetic"', field).encode()
    with pytest.raises(ValueError):
        parse_inventory(raw)


def test_reuse_and_partial_results_are_separate_from_cold_estimates(tmp_path: Path) -> None:
    store, clips = register(tmp_path, b"one", b"two", b"three")
    checked = audit(store, inventory(*clips))
    retained = {"hands_frames": 20, "primary": 17, "pose_frames": 0, "pose": 0}
    retry = {"hands_frames": 20, "primary": 8, "pose_frames": 20, "pose": 18}
    failed_pose = Measurement(True, 50, 100, retained, failed=True)
    retried_pose = Measurement(True, 30, 150, retry, partial_cache=True)
    cold = Measurement(True, 70, 120, retry)
    results: dict[str, Any] = checked.report(
        {
            clips[0].recording_id: failed_pose,
            clips[1].recording_id: retried_pose,
            clips[2].recording_id: cold,
        }
    )
    total = results["total"]
    assert total["hand_checked"] == 3 and total["pose_checked"] == 2
    assert total["failed"] == 1 and total["partial_cache"] == 1 and total["completed"] == 2
    assert total["primary_at_least_10"] == total["primary_without_pose"] == 1
    assert total["coverage"]["hands_frames"] == 60
    assert total["coverage"]["pose_frames"] == 40
    assert total["estimate"]["cold_samples"] == 1
    assert total["estimate"]["elapsed_ms"] == 210
    assert total["estimate"]["primary_at_least_10"] == 0


def test_partial_coverage_costs_and_visible_hand_denominators(tmp_path: Path) -> None:
    store, clips = register(tmp_path, b"a", b"b", b"c", b"d", b"e")
    clips[0] = clips[0].model_copy(update={"second_hand": "out-of-frame", "framing": "cropped"})
    checked = audit(store, inventory(*clips))
    both = {
        "hands_frames": 16,
        "pose_frames": 16,
        "primary": 13,
        "mouth": 12,
        "min_gap_us": 30000,
        "max_gap_us": 41000,
        "resets": 1,
    }
    hands = {"hands_frames": 8, "primary": 0, "min_gap_us": 29000, "max_gap_us": 120000}
    report: dict[str, Any] = checked.report(
        {
            clips[0].recording_id: Measurement(True, 40, 400, both),
            clips[1].recording_id: Measurement(True, 2, 200, hands, cached=True),
            clips[2].recording_id: Measurement(False, 10, 0, {}, failed=True),
            clips[3].recording_id: Measurement(True, 15, 100, {}, failed=True),
        }
    )
    sign = report["by_sign"]["hello"]
    assert sign["second_hand"] == {"out-of-frame": 1, "unknown": 4}
    assert sign["framing"] == {"cropped": 1, "unknown": 4}
    assert sign["primary_at_least_10"] == 1
    assert sign["decode_checked"] == 4 and sign["decodable"] == 3
    assert sign["cached"] == 1 and sign["failed"] == 2
    assert sign["elapsed_ms"] == 67 and sign["size_bytes"] == 700
    assert sign["coverage"]["hands_frames"] == 24
    assert sign["coverage"]["mouth"] == 12 and sign["coverage"]["resets"] == 1
    assert sign["coverage"]["min_gap_us"] == 29000 and sign["coverage"]["max_gap_us"] == 120000
    assert sign["estimate"]["elapsed_ms"] == 200
    assert sign["estimate"]["size_bytes"] == 1500
    with pytest.raises(ValueError):
        Measurement(True, 1, 1, {"private-token": 3})
