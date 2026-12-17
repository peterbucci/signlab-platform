"""Exercise private per-example summaries against registered, synthetic artifacts."""

from pathlib import Path

import numpy as np
import pytest
from signlab_contracts.features import FeaturePlan, Group
from signlab_contracts.presets import presets
from signlab_storage import LocalStore, Source, StorageError

from signlab_worker.extraction.streams import FrameStamp, Hand, Point, StreamBuilder
from signlab_worker.features import preview
from signlab_worker.features.preview import preview_raw, preview_streams


@pytest.fixture
def store(tmp_path: Path) -> LocalStore:
    root = tmp_path / "examples"
    root.mkdir()
    local = LocalStore(tmp_path / "private")
    local.approve("data", root)
    raw = np.random.default_rng(24).random((30, 21, 3), dtype=np.float32)
    np.save(root / "raw.npy", raw)
    np.save(root / "short.npy", raw[:9])
    np.save(root / "processed.npy", np.zeros((30, 126), dtype=np.float32))

    hands, pose = StreamBuilder("hands"), StreamBuilder("pose")
    hand = Hand(tuple(Point(i / 32, 0.5, 0.25) for i in range(21)))
    body = tuple(Point(i / 32, 0.25, 0.0) for i in range(33))
    for i in range(30):
        stamp = FrameStamp(i, 30_000 * i)
        hands.add(stamp, (hand,))
        pose.add(stamp, body if i != 15 else ())
        if i == 8:
            (root / "short").write_bytes(hands.finish().to_bytes())
    (root / "hands").write_bytes(hands.finish().to_bytes())
    (root / "pose").write_bytes(pose.finish().to_bytes())
    return local


def _key(
    store: LocalStore,
    name: str,
    *,
    extraction: str | None = "a" * 64,
    origin: str = "synthetic",
    quality: str | None = None,
) -> str:
    source = Source(
        name,
        "landmarks",
        origin=origin,
        permission_id="generated",
        permitted_uses=("training",),
        extraction_version=extraction,
        quality=quality,
    )
    return store.register("data", [source])[0].artifact.id


@pytest.mark.parametrize("preset", ["v1", "A"])
def test_raw_counts_and_estimate_are_independent_of_observation_count(
    store: LocalStore, preset: str
) -> None:
    plan = presets()[preset]
    raw = _key(store, "raw.npy")
    result = preview_raw(store, plan, raw, count=43)
    assert result.shape == (30, 126) and result.channels == plan.channels
    assert result.streams == ("hands",) and result.plan_sha256 == plan.sha256
    assert result.valid == result.total == 30 * 126 and result.excluded == 0
    assert result.estimated_bytes == 43 * 30 * 126 * 4
    assert [s.name for s in result.stages] == [
        "observations",
        "resample",
        "center",
        "scale",
        "smooth",
        "append-velocity",
        "standardize",
    ]
    assert result.stages[0].shape == (30, 21, 3)
    assert all(s.valid == s.total == np.prod(s.shape) for s in result.stages)
    assert raw not in result.model_dump_json()


def test_raw_rejects_incompatible_plans_and_processed_inputs(store: LocalStore) -> None:
    raw = _key(store, "raw.npy")
    with pytest.raises(ValueError, match="Incompatible"):
        preview_raw(store, presets()["A-image"], raw)
    with pytest.raises(ValueError, match="desktop"):
        preview_raw(
            store, FeaturePlan(groups=(Group(kind="position", points=("primary.0",)),)), raw
        )
    with pytest.raises(ValueError, match="raw float32"):
        preview_raw(store, presets()["A"], _key(store, "processed.npy"))
    with pytest.raises(StorageError, match="unauthorized"):
        preview_raw(store, presets()["A"], _key(store, "raw.npy", quality="flagged"))
    for invalid in (0, -1, True, 2**53):
        with pytest.raises(ValueError, match="count|precision"):
            preview_raw(store, presets()["A"], raw, count=invalid)


def test_excluded_clips_distinct_from_masked_groups(store: LocalStore) -> None:
    plan = presets()["A"]
    for result in (
        preview_raw(store, plan, _key(store, "short.npy")),
        preview_streams(store, plan, _key(store, "short")),
    ):
        assert result.excluded == 1 and result.valid == 0 and result.total == 30 * 126
        assert result.estimated_bytes == 30 * 126 * 4
    secondary = FeaturePlan(groups=(Group(kind="position", points=("secondary.0",)),))
    masked = preview_streams(store, secondary, _key(store, "hands"))
    assert masked.excluded == 0 and masked.valid == 0 and masked.total == 60


def test_stream_preview_counts_each_group_and_only_estimates_batch_size(store: LocalStore) -> None:
    plan = presets()["A-body"]
    result = preview_streams(store, plan, _key(store, "hands"), _key(store, "pose"), count=3)
    assert result.shape == (30, 130)
    assert result.streams == ("hands", "pose")
    assert result.estimated_bytes == 3 * (30 * 130 * 5 + 30 * 8)
    assert result.valid == 30 * 126 + 29 * 2 + 27 * 2
    assert result.total == 30 * 130 and result.excluded == 0
    assert result.stages[6].name == "standardize"
    assert [(s.name, s.valid, s.total) for s in result.stages[-3:]] == [
        ("g0.desktop-v2.primary", 3780, 3780),
        ("g1.position.d0", 58, 60),
        ("g2.position.d1", 54, 60),
    ]


def test_pair_registration_and_permission_checked_before_read(
    store: LocalStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    def unexpected(key: str) -> bytes:
        raise AssertionError("Decoded an unverified stream")

    monkeypatch.setattr(store, "read", unexpected)
    plan = presets()["A-body"]
    hands, pose = _key(store, "hands"), _key(store, "pose")
    with pytest.raises(StorageError, match="unauthorized"):
        preview_streams(store, plan, hands, _key(store, "pose", quality="flagged"))
    with pytest.raises(ValueError, match="selection"):
        preview_streams(store, plan, hands)
    with pytest.raises(ValueError, match="selection"):
        preview_streams(store, presets()["A"], hands, pose)
    for h, p in (
        (hands, hands),
        (hands, _key(store, "pose", origin="participant")),
        (hands, _key(store, "pose", extraction="b" * 64)),
        (_key(store, "hands", extraction=None), _key(store, "pose", extraction=None)),
    ):
        with pytest.raises(ValueError, match="same extraction"):
            preview_streams(store, plan, h, p)


def test_invalid_streams_are_errors_not_exclusions(store: LocalStore) -> None:
    plan = presets()["A-body"]
    pose = _key(store, "pose")
    with pytest.raises(ValueError, match="kind"):
        preview_streams(store, plan, pose, _key(store, "hands"))
    with pytest.raises(ValueError, match="timelines"):
        preview_streams(store, plan, _key(store, "short"), pose)


def test_verify_each_requested_desktop_version_once(monkeypatch: pytest.MonkeyPatch) -> None:
    verified: list[str] = []
    monkeypatch.setattr(preview, "verify_desktop", verified.append)
    preview.verify_plan(presets()["B"])
    assert verified == ["v2"]
    verified.clear()
    preview.verify_plan(
        FeaturePlan(groups=(Group(kind="desktop-v1"), Group(kind="desktop-v2", hand="secondary")))
    )
    assert verified == ["v1", "v2"]
