"""Synthetic checks for the aggregate-only PopSign report."""

import json

import pytest

from signlab_worker.extraction.popsign_report import Report
from signlab_worker.extraction.streams import FrameStamp, Hand, Kind, Point, Stream, StreamBuilder
from signlab_worker.extraction.views import COVERAGE_SCHEMA

SOURCE: dict[str, object] = {
    "label": "thank you",
    "split": "val",
    "signer_id": "private-signer",
    "session_id": None,
    "recording_id": "private-recording",
    "sha256": "private-hash",
}


def pair() -> dict[Kind, Stream]:
    hands, pose = StreamBuilder("hands"), StreamBuilder("pose")
    left = Hand((Point(0.2, 0.3, 0.0),) * 21, "left", 0.99)
    right = Hand((Point(0.8, 0.3, 0.0),) * 21, "right", 0.99)
    points = [Point(0.5, 0.3, 0.0, 0.9, 0.9)] * 33
    points[15] = Point(0.5, 0.3, 0.0, 0.1, 0.9)  # low-visibility left wrist
    for i in range(10):
        stamp = FrameStamp(i, i * 30_000)
        hands.add(stamp, (left, right) if i == 0 else (left,))
        pose.add(stamp, tuple(points) if i else ())
    return {"hands": hands.finish(), "pose": pose.finish()}


def test_report_counts_slots_sides_and_anchors_without_identities() -> None:
    report = Report()
    streams = pair()
    report.add(SOURCE, streams, {"hands": 110, "pose": 190})
    report.add(
        {**SOURCE, "label": "yes", "recording_id": "private-second"},
        {"hands": streams["hands"]},
        {"hands": 120},
    )
    raw = json.dumps(report.summary())
    assert "private" not in raw
    result = json.loads(raw)
    assert result["coverage_schema"] == COVERAGE_SCHEMA
    assert result["by_sign"]["no"]["clips"] == 0
    group = result["by_sign"]["thank you"]
    assert group["clips"] == group["clips_with_both_hands"] == group["primary_at_least_10"] == 1
    counts = group["coverage"]
    assert counts["frames"] == counts["hands_frames"] == counts["pose_frames"] == 10
    assert counts["hand_0"] == counts["left_hand"] == counts["any_hand"] == counts["primary"] == 10
    assert counts["hand_1"] == counts["right_hand"] == counts["both_hands"] == 1
    assert counts["pose"] == counts["head"] == counts["shoulders"] == counts["right_wrist"] == 9
    assert counts["wrists"] == counts["left_wrist"] == 0
    total = result["total"]
    assert total["stream_bytes"] == {"hands": 230, "pose": 190}
    assert total["total_stream_bytes"] == 420
    assert total["clips_by_split"] == {"train": 0, "val": 2, "test": 0}
    assert total["signer_count"] == 1
    assert total["session_count"] == total["unknown_signer_clips"] == 0
    assert total["unknown_session_clips"] == total["clips"] == 2
    assert total["framing_unknown_clips"] == total["occlusion_unknown_clips"] == 2
    assert total["hand_checked"] == total["primary_at_least_10"] == 2
    assert total["pose_checked"] == total["primary_without_pose"] == 1
    assert total["coverage"]["pose_frames"] == 10
    assert total["coverage"]["frames"] == 20
    assert total["observed_time_us"] == 540_000


def test_timing_and_missing_observations_across_recordings() -> None:
    report = Report()
    hands = StreamBuilder("hands")
    hands.add(FrameStamp(0, 0), ())
    report.add(SOURCE, {"hands": hands.finish()}, {"hands": 10})
    before = report.summary()
    pose = StreamBuilder("pose")
    for i, timestamp in enumerate([100, 20_100, 200_100, 10]):
        pose.add(FrameStamp(i, timestamp), ())
    report.add({"label": "yes", "split": "train"}, {"pose": pose.finish()}, {"pose": 40})
    report.add(SOURCE, pair(), {"hands": 20, "pose": 30})

    assert json.loads(json.dumps(before))["total"]["clips"] == 1
    total = json.loads(json.dumps(report.summary()))["total"]
    counts = total["coverage"]
    assert counts["frames"] == 15
    assert counts["hands_frames"] == 11
    assert counts["pose_frames"] == 14
    assert counts["min_gap_us"] == 20_000
    assert counts["max_gap_us"] == 180_000
    assert counts["resets"] == counts["gaps"] == 1
    assert total["observed_time_us"] == 470_000
    assert total["unknown_signer_clips"] == total["second_hand_cause_unknown_clips"] == 1
    assert total["primary_at_least_10"] == 1


def test_invalid_inputs_cannot_partially_change_report_or_expose_values() -> None:
    report = Report()
    before = report.summary()
    streams = pair()
    sizes: dict[Kind, int] = {"hands": 1, "pose": 2}
    for key in ("label", "split"):
        with pytest.raises(ValueError, match="^Unknown PopSign (sign|split)$"):
            report.add({**SOURCE, key: "private"}, streams, sizes)
    with pytest.raises(ValueError, match="Invalid stream sizes"):
        report.add(SOURCE, streams, {"hands": 1})
    with pytest.raises(ValueError, match="Invalid stream sizes"):
        report.add(SOURCE, streams, {"hands": -1, "pose": 2})
    other = StreamBuilder("pose")
    other.add(FrameStamp(0, 0), ())
    with pytest.raises(ValueError, match="Incompatible source timelines"):
        report.add(SOURCE, {**streams, "pose": other.finish()}, sizes)
    assert before == report.summary()
