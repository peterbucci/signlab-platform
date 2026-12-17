"""Synthetic #75 streams. No signer data, network access or model tensors."""

from collections.abc import Callable, Sequence
from dataclasses import replace

import numpy as np
import pytest
from signlab_contracts.features import FeaturePlan, Group

from signlab_worker.desktop_preprocessing import preprocess_desktop
from signlab_worker.extraction.streams import FrameStamp, Hand, Point, Stream, StreamBuilder
from signlab_worker.extraction.views import primary_hand
from signlab_worker.features.signals import transform


def _hand(x: float = 0.25, y: float = 0.25, side: str | None = "left") -> Hand:
    points = [Point(x + j / 256, y, 0.0) for j in range(21)]
    points[8] = Point(x, y + 1 / 8, 0.0)
    points[9] = Point(x + 3 / 32, y, 4 / 32)
    return Hand(tuple(points), side=side)


def _pose(i: int) -> tuple[Point, ...]:
    points = [Point(0.5, 0.25, 0.0)] * 33
    points[11:13] = [Point(0.25, 0.5, -0.2), Point(0.75, 0.5, 0.2)]
    points[23:25] = [Point(0.25, 0.75, 0.0), Point(0.75, 0.75, 0.0)]
    return tuple(points)


def _clip(
    detections: Callable[[int], tuple[Hand, ...]] = lambda i: (_hand(),),
    body: Callable[[int], tuple[Point, ...]] = _pose,
    times: Sequence[int] = range(0, 900_000, 30_000),
) -> tuple[Stream, Stream]:
    hands, pose = StreamBuilder("hands"), StreamBuilder("pose")
    for i, time in enumerate(times):
        stamp = FrameStamp(i, time)
        hands.add(stamp, detections(i))
        pose.add(stamp, body(i))
    return hands.finish(), pose.finish()


def test_wrist_shape_survives_translation_but_signing_location_changes() -> None:
    plan = FeaturePlan(
        groups=(
            Group(kind="desktop-v2"),
            Group(
                kind="position",
                points=("primary.9",),
                axes="xyz",
                reference="primary-wrist",
                scale="primary-hand",
            ),
            Group(kind="position", points=("primary.0",), reference="pose.0"),
            Group(
                kind="position",
                points=("primary.0",),
                reference="shoulders",
                scale="shoulder-width",
            ),
            Group(kind="position", points=("primary.0",), reference="torso"),
            Group(kind="distance", points=("primary.0", "pose.9"), scale="shoulder-width"),
        )
    )
    hands, pose = _clip()
    head = transform(plan, hands, pose)
    chest = transform(plan, *_clip(lambda i: (_hand(y=0.625),)))
    np.testing.assert_array_equal(
        head.values[:, :126], preprocess_desktop(primary_hand(hands), version="v2")
    )
    np.testing.assert_array_equal(head.values[:, :129], chest.values[:, :129])
    np.testing.assert_allclose(
        head.values[0, 126:], [0.6, 0, 0.8, -0.25, 0, -0.5, -0.5, -0.25, -0.375, 0.5]
    )
    np.testing.assert_allclose(
        chest.values[0, 129:], [-0.25, 0.375, -0.5, 0.25, -0.25, 0, np.hypot(0.5, 0.75)]
    )
    assert head.valid.all() and head.valid.shape == head.values.shape == plan.shape
    assert head.values.dtype == np.float32 and head.time_us.dtype == np.int64
    assert all(not a.flags.writeable for a in (head.valid, head.values, head.time_us))


def test_orientation_and_distance_preserve_unmirrored_track_identity() -> None:
    def both(i: int) -> tuple[Hand, ...]:
        left = _hand(side="right" if i == 4 else "left")
        right = _hand(0.75, side="left" if i == 4 else "right")
        return (right, left) if i % 2 else (left, right)

    groups = (
        Group(kind="position", points=("primary.0", "secondary.0")),
        Group(
            kind="position",
            points=("primary.0",),
            reference="secondary-wrist",
            scale="secondary-hand",
        ),
        Group(kind="distance", points=("primary.0", "secondary.0")),
        Group(kind="orientation", points=("primary.0", "primary.9", "secondary.0", "secondary.8")),
        Group(kind="orientation", points=("primary.0", "primary.8", "secondary.0", "secondary.9")),
    )
    hands, _ = _clip(both)
    a = transform(FeaturePlan(groups=groups), hands)
    b = transform(FeaturePlan(groups=groups, primary="right"), hands)
    assert (a.primary_id, a.secondary_id) == (1, 2)
    assert (b.primary_id, b.secondary_id) == (2, 1)
    np.testing.assert_allclose(
        a.values, np.tile([0.25, 0.25, 0.75, 0.25, -3.2, 0, 0.5, 0, 1, 0, -1], (30, 1))
    )
    np.testing.assert_allclose(b.values[:, :6], np.tile([0.75, 0.25, 0.25, 0.25, 3.2, 0], (30, 1)))
    unknown, _ = _clip(lambda i: (_hand(side=None),))
    with pytest.raises(ValueError, match="No usable"):
        transform(FeaturePlan(groups=groups, primary="left"), unknown)


def test_pose_quality_and_degenerate_geometry_mask_only_affected_channels() -> None:
    def body(i: int) -> tuple[Point, ...]:
        points = list(_pose(i))
        if i == 1:
            points[11] = replace(points[11], visibility=0.49)
        if i == 2:
            points[23] = replace(points[23], presence=0.1)
        if i == 3:
            points[12] = points[11]
        if i == 4:
            points[0] = replace(points[0], x=1.1)
        return tuple(points) if i else ()

    plan = FeaturePlan(
        groups=(
            Group(kind="position", points=("primary.0", "pose.0")),
            Group(kind="position", points=("primary.0",), reference="torso"),
            Group(kind="distance", points=("primary.0", "pose.0"), scale="shoulder-width"),
            Group(kind="orientation", points=("pose.11", "pose.12", "primary.0", "primary.8")),
        )
    )
    hands, pose = _clip(body=body)
    with pytest.raises(ValueError, match="Pose stream unavailable"):
        transform(plan, hands)
    masks = transform(plan, hands, pose)
    assert masks.valid[5:].all()
    np.testing.assert_array_equal(
        masks.valid[:5],
        [
            [1, 1, 0, 0, 0, 0, 0, 0, 0],
            [1, 1, 1, 1, 0, 0, 0, 0, 0],
            [1, 1, 1, 1, 0, 0, 1, 1, 1],
            [1, 1, 1, 1, 1, 1, 0, 0, 0],
            [1, 1, 0, 0, 1, 1, 0, 1, 1],
        ],
    )
    np.testing.assert_array_equal(np.isnan(masks.values), ~masks.valid)
    empty = transform(plan, *_clip(body=lambda i: ()))
    assert np.isnan(empty.values[:, 2:]).all()


def test_motion_uses_real_intervals_after_geometry_and_restarts_after_gap() -> None:
    times = [i * 30_000 + (i % 2) * 10_000 + (40_000 if i >= 15 else 0) for i in range(30)]
    t = np.array(times) / 1e6
    hands, pose = _clip(lambda i: (_hand(0.5 + 0.1 * t[i] + 0.05 * t[i] ** 2),), times=times)
    plan = FeaturePlan(
        max_gap_us=50_000,
        groups=(
            Group(
                kind="distance",
                points=("primary.0", "pose.0"),
                scale="shoulder-width",
                derivative=1,
            ),
            Group(
                kind="distance",
                points=("primary.0", "pose.0"),
                scale="shoulder-width",
                derivative=2,
            ),
        ),
    )
    result = transform(plan, hands, pose)
    np.testing.assert_array_equal(result.time_us, times)
    np.testing.assert_array_equal(np.flatnonzero(~result.valid[:, 0]), [0, 15])
    np.testing.assert_array_equal(np.flatnonzero(~result.valid[:, 1]), [0, 1, 15, 16])
    speed = 0.2 + 0.1 * (t[:-1] + t[1:])
    np.testing.assert_allclose(np.delete(result.values[1:, 0], 14), np.delete(speed, 14), atol=1e-5)
    np.testing.assert_allclose(result.values[result.valid[:, 1], 1], 0.2, atol=5e-4)


def test_secondary_desktop_is_aligned_only_to_supported_runs() -> None:
    plan = FeaturePlan(
        groups=(
            Group(kind="desktop-v1", hand="secondary"),
            Group(kind="distance", points=("primary.0", "secondary.0")),
        )
    )

    def both(i: int) -> tuple[Hand, ...]:
        return _hand(), _hand(0.75, 0.25 + i / 256, side="right")

    hands, _ = _clip(both)
    full = transform(plan, hands)
    np.testing.assert_array_equal(
        full.values[:, :126], preprocess_desktop(primary_hand(hands, track_id=2), version="v1")
    )
    # A short run, a missed frame and a longer run, then a newly assigned track.
    partial = transform(plan, *_clip(lambda i: (_hand(),) if i in (6, 20, 21, 22) else both(i)))
    assert partial.secondary_id == 2
    np.testing.assert_array_equal(np.flatnonzero(partial.valid[:, 0]), np.arange(7, 20))
    np.testing.assert_array_equal(np.flatnonzero(partial.valid[:, -1]), np.delete(np.arange(20), 6))
    solo = transform(plan, *_clip())
    assert solo.secondary_id is None and not solo.valid.any() and np.isnan(solo.values).all()


def test_missing_primary_and_stale_samples_are_not_bridged() -> None:
    plan = FeaturePlan(max_age_us=10_000, groups=(Group(kind="position", points=("primary.0",)),))
    times = range(0, 550_000, 50_000)
    hands, _ = _clip(lambda i: () if i == 5 else (_hand(),), times=times)
    result = transform(plan, hands)
    nearest = np.min(np.abs(np.delete(np.array(times), 5)[:, None] - result.time_us), axis=0)
    expected = (nearest <= plan.max_age_us) & (
        (result.time_us <= 200_000) | (result.time_us >= 300_000)
    )
    np.testing.assert_array_equal(result.valid[:, 0], expected)
    assert result.valid[0].all() and result.valid[-1].all()
    assert np.isnan(result.values[~expected]).all()
    reset = list(range(0, 300_000, 50_000)) * 2
    with pytest.raises(ValueError, match="Too few"):
        transform(plan, *_clip(times=reset))


def test_uncertain_observation_is_omitted_from_desktop_and_breaks_motion() -> None:
    hands, _ = _clip(lambda i: (_hand(0.25 + i / 256),), times=range(0, 930_000, 30_000))
    frames = list(hands.frames)
    hand, _ = frames[10].hands
    assert hand is not None
    frames[10] = replace(frames[10], hands=(replace(hand, uncertain=True), None))
    hands = replace(hands, frames=tuple(frames))
    plan = FeaturePlan(
        groups=(
            Group(kind="desktop-v2"),
            Group(kind="position", points=("primary.0",), derivative=1),
        )
    )
    result = transform(plan, hands)
    np.testing.assert_array_equal(
        result.values[:, :126], preprocess_desktop(primary_hand(hands), version="v2")
    )
    np.testing.assert_array_equal(result.time_us, np.delete(np.arange(31) * 30_000, 10))
    np.testing.assert_array_equal(np.flatnonzero(~result.valid[:, -2]), [0, 10])
    np.testing.assert_allclose(result.values[result.valid[:, -2], -2], 1 / 256 / 0.03)
