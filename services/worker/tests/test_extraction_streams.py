"""Synthetic source observations only. No media, tracking tasks or camera needed."""

import json
from typing import Any

import pytest

from signlab_worker.extraction.streams import (
    MAX_GAP_US,
    FrameStamp,
    Hand,
    Point,
    Stream,
    StreamBuilder,
)


def hand(x: float, side: str | None = None) -> Hand:
    return Hand(tuple(Point(x, 0.5, -i / 100) for i in range(21)), side, 0.9 if side else None)


def pose() -> tuple[Point, ...]:
    return tuple(Point(i / 30, -i / 25, -i / 31, i / 32, 0.75) for i in range(33))


def test_two_hands_and_full_pose_preserve_source_timing_and_scores() -> None:
    hands = StreamBuilder("hands")
    body = StreamBuilder("pose")
    stamps = [FrameStamp(i, t) for i, t in enumerate([-6000, 22000, 61000, 91110])]
    for i, stamp in enumerate(stamps):
        hands.add(stamp, (hand(0.1, "left"), hand(0.8, "right")) if i != 2 else ())
        body.add(stamp, pose() if i != 1 else ())

    one, two = hands.finish(), body.finish()
    assert [f.stamp for f in one.frames] == [f.stamp for f in two.frames] == stamps
    assert [f.gap_us for f in two.frames] == [None, 28000, 39000, 30110]
    assert not any(f.reset for f in one.frames)
    assert one.frames[2].hands == (None, None)
    assert one.frames[2].valid == (False,) * 42
    assert two.frames[1].pose == ()
    assert two.frames[1].valid == (False,) * 33
    assert two.frames[0].pose == pose()
    assert two.frames[0].pose[32].x > 1.0
    assert two.frames[0].pose[0].visibility == 0
    assert two.frames[0].valid == (True,) * 33
    assert sum(one.frames[0].valid + two.frames[0].valid) * 3 == 225
    for stream in one, two:
        assert Stream.from_bytes(stream.to_bytes()) == stream
        assert stream.to_bytes() == Stream.from_bytes(stream.to_bytes()).to_bytes()


def test_motion_maintains_tracks_across_order_and_side_changes() -> None:
    builder = StreamBuilder("hands")
    # The rightward hand is on the left in frame 1, then on the right in frame 2.
    # Both side classifications flip in frame 2. Keep the reported values intact.
    for i, (x, side_a, side_b) in enumerate(
        [
            (0.2, "left", "right"),
            (0.4, "left", "right"),
            (0.6, "right", "left"),
            (0.8, "left", "right"),
        ]
    ):
        row = (hand(x, side_a), hand(1 - x, side_b))
        builder.add(FrameStamp(i, i * 33_333), row if i % 2 else row[::-1])
    stream = builder.finish()
    for i, frame in enumerate(stream.frames):
        first, second = frame.hands
        assert first and second and first.track_id == 1 and second.track_id == 2
        assert first.points[0].x == pytest.approx((i + 1) / 5)
        assert first.side == ("right" if i == 2 else "left")
        assert first.confidence == second.confidence == 0.9
        assert first.points[0].visibility is None
    assert Stream.from_bytes(stream.to_bytes()) == stream


def test_ambiguous_crossing_preserves_observations_and_flags_uncertainty() -> None:
    builder = StreamBuilder("hands")
    for i, x in enumerate([0.3, 0.5, 0.7]):
        builder.add(FrameStamp(i, i * 25000), (hand(x), hand(1 - x)))
    _, overlap, final = builder.finish().frames
    assert all(h is not None and h.uncertain and h.side is None for h in overlap.hands)
    a, b = final.hands
    assert a and b and a.track_id == 1 and b.track_id == 2
    assert a.points[0].x > b.points[0].x


def test_short_and_long_occlusions_expire_each_track_separately() -> None:
    builder = StreamBuilder("hands")
    for i in range(8):
        row: tuple[Hand, ...] = (hand(0.75),)
        if i in (0, 3, 7):
            row += (hand(0.25),)
        builder.add(FrameStamp(i, i * 20_000), row)
    stream = builder.finish()
    for frame in stream.frames:
        left, right = frame.hands
        assert right and right.track_id == 2
        if frame.index in (0, 3):
            assert left and left.track_id == 1
        elif frame.index == 7:
            assert left and left.track_id == 3
        else:
            assert left is None
            assert frame.valid == (False,) * 21 + (True,) * 21
    assert Stream.from_bytes(stream.to_bytes()) == stream


def test_native_timestamp_resets_and_long_gaps_never_share_track_ids() -> None:
    builder = StreamBuilder("hands")
    times = [0, MAX_GAP_US, MAX_GAP_US, -400, MAX_GAP_US + 100, MAX_GAP_US + 33333]
    for i, us in enumerate(times):
        builder.add(FrameStamp(i, us), (hand(0.5),))
    frames = builder.finish().frames
    assert [f.reset for f in frames] == [False, False, True, True, True, False]
    assert [f.gap_us for f in frames] == [None, MAX_GAP_US, None, None, MAX_GAP_US + 500, 33233]
    assert [h.track_id for f in frames for h in f.hands if h] == [1, 1, 2, 3, 4, 4]


def test_invalid_or_duplicate_rows_are_never_cached() -> None:
    builder = StreamBuilder("hands")
    with pytest.raises(ValueError):
        builder.finish()
    with pytest.raises(ValueError):
        builder.add(FrameStamp(0, 0), (hand(0.5),) * 3)
    with pytest.raises(ValueError):
        builder.add(FrameStamp(0, 0), pose())
    with pytest.raises(ValueError):
        StreamBuilder("pose").add(FrameStamp(0, 0), pose()[:-1])
    with pytest.raises(ValueError):
        StreamBuilder("pose").add(FrameStamp(0, 0), (hand(0.5),))
    builder.add(FrameStamp(0, 0), ())
    with pytest.raises(ValueError):
        builder.add(FrameStamp(0, 50000), ())
    assert len(builder.finish().frames) == 1


@pytest.mark.parametrize("bad", [float("inf"), float("-inf"), float("nan")])
def test_finite_image_points_only(bad: float) -> None:
    with pytest.raises(ValueError):
        Point(0.0, 1.0, bad)


def test_missing_or_malformed_measurements() -> None:
    points = hand(0.5).points
    with pytest.raises(ValueError):
        Point(1.0, 1.0, 1.0, visibility=1.01)
    with pytest.raises(ValueError):
        Hand(points[:-1])
    with pytest.raises(ValueError):
        Hand(points, "left", -0.1)
    with pytest.raises(ValueError):
        Hand(points, "invalid")


@pytest.mark.parametrize("problem", ["schema", "mask", "track", "reset", "timestamp", "unknown"])
def test_cache_rejects_inconsistent_metadata(problem: str) -> None:
    builder = StreamBuilder("hands")
    for i in range(2):
        builder.add(FrameStamp(i, i * 40000), (hand(0.1), hand(0.7)))
    value: dict[str, Any] = json.loads(builder.finish().to_bytes())
    second = value["frames"][1]
    if problem == "schema":
        del value["schema"]
    elif problem == "mask":
        second["valid"][0] = False
    elif problem == "track":
        second["hands"][1]["track_id"] = 1
    elif problem == "reset":
        second["reset"] = True
    elif problem == "timestamp":
        second["stamp"]["time_us"] = 0
    else:
        second["filename"] = "private"
    raw = json.dumps(value, separators=(",", ":")).encode()
    with pytest.raises(ValueError):
        Stream.from_bytes(raw)
