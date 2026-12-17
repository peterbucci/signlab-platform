"""Exercise the private views with generated normalized coordinates only."""

from dataclasses import replace

import numpy as np
import pytest

from signlab_worker.desktop_preprocessing import DesktopVersion, preprocess_desktop
from signlab_worker.extraction.streams import FrameStamp, Hand, Point, Stream, StreamBuilder
from signlab_worker.extraction.views import (
    COVERAGE_KEYS,
    coverage,
    hands_only,
    pose_only,
    primary_hand,
    synchronized,
)


def hand(x: float, side: str | None = None) -> Hand:
    return Hand(tuple(Point(x + j / 1000, 0.4 + j / 500, -j / 100) for j in range(21)), side, 0.9)


def pose() -> tuple[Point, ...]:
    return tuple(Point(j / 100, 0.5, -j / 50, 0.6, 0.7) for j in range(33))


def test_source_timing_full_layout_and_gaps() -> None:
    a, b = StreamBuilder("hands"), StreamBuilder("pose")
    times = (-500, 30_000, 80_000, 200_000, 0)
    first, second = hand(0.1, "left"), hand(0.8, "right")
    for i, time in enumerate(times):
        stamp = FrameStamp(i, time)
        a.add(stamp, (second, first) if i == 0 else (second,) if i == 1 else ())
        b.add(stamp, pose() if i in (0, 3) else ())
    hands = Stream.from_bytes(a.finish().to_bytes())
    body = Stream.from_bytes(b.finish().to_bytes())
    view = synchronized(hands, body, require_second_hand=True)
    assert view.xyz.shape == (5, 75, 3) and view.xyz[0].size == 225
    assert tuple(s.time_us for s in view.stamps) == times
    assert view.gap_us == (None, 30_500, 50_000, 120_000, None)
    assert view.reset == (False, False, False, True, True)
    assert not view.xyz.flags.writeable and not view.valid.flags.writeable
    np.testing.assert_array_equal(view.valid.sum(axis=1), [75, 21, 0, 33, 0])
    np.testing.assert_array_equal(np.isfinite(view.xyz).all(axis=2), view.valid)
    assert np.isnan(view.xyz[~view.valid]).all()
    assert np.isnan(view.presence[1:3]).all()
    assert np.isnan(view.visibility[0, :42]).all()
    np.testing.assert_allclose(
        view.xyz[0, :, 0], [p.x for p in first.points + second.points + pose()]
    )
    np.testing.assert_allclose(view.xyz[0, 42:, 2], [p.z for p in pose()])
    retained = view.hand_slots[1][1]
    assert retained is not None and retained.side == "right" and retained.confidence == 0.9
    assert view.hand_slots[1][0] is None
    assert view.hand_slots[0][1] == retained
    both = hands_only(hands, require_second_hand=True)
    assert both.hand_slots == view.hand_slots
    np.testing.assert_array_equal(both.xyz, view.xyz[:, :42])
    np.testing.assert_array_equal(both.valid, view.valid[:, :42])
    isolated = pose_only(body)
    assert isolated.hand_slots == ()
    np.testing.assert_array_equal(isolated.xyz, view.xyz[:, 42:])
    np.testing.assert_array_equal(isolated.valid, view.valid[:, 42:])
    counts = coverage(hands, body)
    assert counts["gaps"] == counts["resets"] == 1
    assert counts["min_gap_us"] == 30_500 and counts["max_gap_us"] == 120_000
    assert counts["frames"] == counts["hands_frames"] == counts["pose_frames"] == 5
    assert counts["pose"] == 2
    assert counts["both_hands"] == counts["hand_0"] == counts["left_hand"] == 1
    assert counts["primary"] == counts["hand_1"] == counts["right_hand"] == 2


@pytest.mark.parametrize("index,time,length", [(0, 501, 1), (1, 500, 1), (0, 500, 2)])
def test_rejects_inconsistent_timelines(index: int, time: int, length: int) -> None:
    a, b = StreamBuilder("hands"), StreamBuilder("pose")
    a.add(FrameStamp(0, 500), ())
    for i in range(length):
        b.add(FrameStamp(index + i, time + i), ())
    with pytest.raises(ValueError, match="timelines"):
        synchronized(a.finish(), b.finish())
    with pytest.raises(ValueError, match="timelines"):
        coverage(a.finish(), b.finish())


@pytest.mark.parametrize("plan", ["v1", "v2"])
def test_primary_uses_only_observations_and_works_without_pose(plan: DesktopVersion) -> None:
    source = StreamBuilder("hands")
    expected = []
    for i in range(12):
        chosen = hand(0.2 + i / 250, "right" if i % 2 else "left")
        other = hand(0.8)
        if i == 5:
            source.add(FrameStamp(i, i * 30_000), (other,))
        else:
            source.add(FrameStamp(i, i * 30_000), (chosen, other) if i < 8 else (chosen,))
            expected.append([(p.x, p.y, p.z) for p in chosen.points])
    hands = source.finish()
    rows = primary_hand(hands)
    assert rows.shape == (11, 21, 3) and rows.dtype == np.float32
    np.testing.assert_array_equal(rows, np.asarray(expected, dtype=np.float32))
    assert preprocess_desktop(rows, version=plan).shape == (30, 126)
    counts = coverage(hands, None)
    assert counts["primary"] == 11 and counts["pose_frames"] == 0
    assert primary_hand(hands, track_id=2).shape == (8, 21, 3)
    with pytest.raises(ValueError, match="selected hand"):
        primary_hand(hands, track_id=3)
    with pytest.raises(ValueError, match="Pose stream unavailable"):
        synchronized(hands, None)


def test_primary_never_combines_tracks_across_clock_reset_or_ambiguous_assignment() -> None:
    source = StreamBuilder("hands")
    for i in range(12):
        source.add(FrameStamp(i, (i % 6) * 30_000), (hand(0.4),) if i < 6 else (hand(0.5),))
    hands = source.finish()
    rows = primary_hand(hands)
    assert len(rows) == coverage(hands, None)["primary"] == 6
    np.testing.assert_allclose(rows[:, 0, 0], 0.4)
    with pytest.raises(ValueError, match="Too few hand observations"):
        preprocess_desktop(rows, version="v2")
    paired = StreamBuilder("hands")
    paired.add(FrameStamp(0, 0), (hand(0.45), hand(0.55)))
    paired.add(FrameStamp(1, 30_000), (hand(0.5), hand(0.5)))
    counts = coverage(paired.finish(), None)
    assert counts["uncertain_hand"] == 1
    assert counts["both_hands"] == 2 and counts["primary"] == 1
    assert len(primary_hand(paired.finish())) == 1


def test_coverage_preserves_low_scores_and_unknown_anchor_quality() -> None:
    body = StreamBuilder("pose")
    points = list(pose())
    points[2] = replace(points[2], visibility=0.5)
    points[5] = replace(points[5], presence=0.49)
    points[9] = replace(points[9], visibility=0.49)
    points[12] = replace(points[12], visibility=None, presence=None)
    points[24] = replace(points[24], x=1.1)
    body.add(FrameStamp(0, 10), tuple(points))
    source = body.finish()
    view = pose_only(source)
    assert view.valid.all()
    assert np.isnan(view.visibility[0, 12]) and np.isnan(view.presence[0, 12])
    assert view.visibility[0, 9] == pytest.approx(0.49)
    assert view.presence[0, 5] == pytest.approx(0.49)
    assert view.xyz[0, 24, 0] == pytest.approx(1.1)
    counts = coverage(None, source)
    assert counts["hands_frames"] == 0
    assert counts["pose_frames"] == counts["pose"] == counts["pose_unknown_scores"] == 1
    assert counts["head"] == counts["left_eye"] == counts["mouth_right"] == 1
    assert counts["right_eye"] == counts["mouth_left"] == counts["mouth"] == 0
    assert counts["shoulders"] == counts["elbows"] == counts["wrists"] == 1
    assert counts["left_hip"] == 1 and counts["right_hip"] == counts["hips"] == 0
    assert all(type(count) is int for count in counts.values())


def test_unavailable_tasks_are_distinct_from_frames_without_detections() -> None:
    a, b = StreamBuilder("hands"), StreamBuilder("pose")
    a.add(FrameStamp(0, 500), ())
    b.add(FrameStamp(0, 500), ())
    hands, body = a.finish(), b.finish()
    assert not synchronized(hands, body).valid.any()
    assert coverage(None, None) == dict.fromkeys(COVERAGE_KEYS, 0)
    assert coverage(hands, body)["frames"] == 1
    with pytest.raises(ValueError, match="selected hand"):
        primary_hand(hands)
    with pytest.raises(ValueError, match="Hands stream unavailable"):
        primary_hand(None)
    with pytest.raises(ValueError, match="Hands stream unavailable"):
        synchronized(None, body)
    with pytest.raises(ValueError, match="Pose stream unavailable"):
        pose_only(None)
    with pytest.raises(ValueError, match="Expected a pose"):
        pose_only(hands)
    with pytest.raises(ValueError, match="Expected a hands"):
        primary_hand(body)
    one = StreamBuilder("hands")
    one.add(FrameStamp(0, 500), (hand(0.5),))
    with pytest.raises(ValueError, match="two-hand"):
        hands_only(one.finish(), require_second_hand=True)
    with pytest.raises(ValueError, match="two-hand"):
        synchronized(one.finish(), body, require_second_hand=True)
