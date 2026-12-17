"""Read-only views of verified extraction streams from one source recording."""

from collections import Counter
from dataclasses import dataclass
from itertools import pairwise

import numpy as np
from numpy.typing import NDArray

from .streams import MAX_GAP_US, Frame, FrameStamp, Hand, Point, Stream

# Match the pilot quality diagnostics. Changing this reporting rule never invalidates a stream.
COVERAGE_SCHEMA = "signlab-landmark-coverage/1"
_MIN_POSE_SCORE = 0.5
_ANCHORS = {
    "head": 0,  # nose
    "left_eye": 2,
    "right_eye": 5,
    "mouth_left": 9,
    "mouth_right": 10,
    "left_shoulder": 11,
    "right_shoulder": 12,
    "left_elbow": 13,
    "right_elbow": 14,
    "left_wrist": 15,
    "right_wrist": 16,
    "left_hip": 23,
    "right_hip": 24,
}
_PAIRS = {
    "mouth": ("mouth_left", "mouth_right"),
    "shoulders": ("left_shoulder", "right_shoulder"),
    "elbows": ("left_elbow", "right_elbow"),
    "wrists": ("left_wrist", "right_wrist"),
    "hips": ("left_hip", "right_hip"),
}
COVERAGE_KEYS = (
    "frames",
    "resets",
    "gaps",
    "min_gap_us",
    "max_gap_us",
    "hands_frames",
    "pose_frames",
    "hand_0",
    "hand_1",
    "both_hands",
    "left_hand",
    "right_hand",
    "uncertain_hand",
    "primary",
    "pose",
    "pose_unknown_scores",
    *_ANCHORS,
    *_PAIRS,
)


@dataclass(frozen=True, eq=False)
class Timeline:
    """Unmirrored hand slots followed by pose in native point order. Missing values are NaN."""

    stamps: tuple[FrameStamp, ...]
    gap_us: tuple[int | None, ...]
    reset: tuple[bool, ...]
    hand_slots: tuple[tuple[Hand | None, ...], ...]
    xyz: NDArray[np.float32]
    valid: NDArray[np.bool_]
    visibility: NDArray[np.float32]
    presence: NDArray[np.float32]


def _frames(hands: Stream | None, pose: Stream | None) -> tuple[Frame, ...]:
    if hands is not None and hands.kind != "hands":
        raise ValueError("Expected a hands stream")
    if pose is not None and pose.kind != "pose":
        raise ValueError("Expected a pose stream")
    if hands is None:
        return pose.frames if pose is not None else ()
    if pose is not None and (
        len(hands.frames) != len(pose.frames)
        or any(
            (a.stamp, a.gap_us, a.reset) != (b.stamp, b.gap_us, b.reset)
            for a, b in zip(hands.frames, pose.frames, strict=True)
        )
    ):
        raise ValueError("Incompatible source timelines")
    return hands.frames


def _timeline(
    hands: Stream | None, pose: Stream | None, *, require_second_hand: bool = False
) -> Timeline:
    frames = _frames(hands, pose)
    if require_second_hand and not any(all(frame.hands) for frame in frames):
        raise ValueError("No simultaneous two-hand observations")
    width = (42 if hands else 0) + (33 if pose else 0)
    shape = (len(frames), width)
    xyz = np.full((*shape, 3), np.nan, dtype=np.float32)
    visibility = np.full(shape, np.nan, dtype=np.float32)
    presence = np.full(shape, np.nan, dtype=np.float32)
    valid = np.zeros(shape, dtype=np.bool_)

    def put(i: int, start: int, points: tuple[Point, ...]) -> None:
        for j, point in enumerate(points, start):
            if valid[i, j]:
                xyz[i, j] = point.x, point.y, point.z
                if point.visibility is not None:
                    visibility[i, j] = point.visibility
                if point.presence is not None:
                    presence[i, j] = point.presence

    if hands is not None:
        for i, frame in enumerate(hands.frames):
            valid[i, :42] = frame.valid
            for slot, hand in enumerate(frame.hands):
                if hand is not None:
                    put(i, slot * 21, hand.points)
    if pose is not None:
        for i, frame in enumerate(pose.frames):
            valid[i, -33:] = frame.valid
            put(i, width - 33, frame.pose)
    for array in (xyz, valid, visibility, presence):
        array.setflags(write=False)
    return Timeline(
        tuple(f.stamp for f in frames),
        tuple(f.gap_us for f in frames),
        tuple(f.reset for f in frames),
        tuple(f.hands for f in hands.frames) if hands else (),
        xyz,
        valid,
        visibility,
        presence,
    )


def hands_only(hands: Stream | None, *, require_second_hand: bool = False) -> Timeline:
    """Read both hand slots without requiring pose or guessing missing hands."""
    if hands is None:
        raise ValueError("Hands stream unavailable")
    return _timeline(hands, None, require_second_hand=require_second_hand)


def pose_only(pose: Stream | None) -> Timeline:
    """Read 33 pose points without requiring the hand task."""
    if pose is None:
        raise ValueError("Pose stream unavailable")
    return _timeline(None, pose)


def synchronized(
    hands: Stream | None, pose: Stream | None, *, require_second_hand: bool = False
) -> Timeline:
    """Return 75 points per frame with gaps intact and no synthesized observations."""
    if hands is None:
        raise ValueError("Hands stream unavailable")
    if pose is None:
        raise ValueError("Pose stream unavailable")
    return _timeline(hands, pose, require_second_hand=require_second_hand)


def _observed(frame: Frame) -> list[tuple[int, Hand]]:
    return [
        (slot, hand)
        for slot, hand in enumerate(frame.hands)
        if hand is not None and all(frame.valid[slot * 21 : (slot + 1) * 21])
    ]


def _lengths(hands: Stream) -> Counter[int]:
    return Counter(
        hand.track_id
        for frame in hands.frames
        for _, hand in _observed(frame)
        if not hand.uncertain and hand.track_id is not None
    )


def primary_hand(hands: Stream | None, *, track_id: int | None = None) -> NDArray[np.float32]:
    """Select one track for #66. Omit absent and uncertain rows without interpolation.

    By default take the most complete track, breaking ties by earliest assigned ID.
    The consuming desktop plan applies its own minimum observation count.
    """
    if hands is None:
        raise ValueError("Hands stream unavailable")
    _frames(hands, None)
    lengths = _lengths(hands)
    if track_id is None and lengths:
        track_id = min(lengths, key=lambda key: (-lengths[key], key))
    if track_id is None or track_id not in lengths:
        raise ValueError("No usable observations for the selected hand")
    rows = [
        [(p.x, p.y, p.z) for p in hand.points]
        for frame in hands.frames
        for _, hand in _observed(frame)
        if hand.track_id == track_id and not hand.uncertain
    ]
    return np.asarray(rows, dtype=np.float32)


def _visible(point: Point) -> bool:
    return (
        0.0 <= point.x <= 1.0
        and 0.0 <= point.y <= 1.0
        and all(
            score is None or score >= _MIN_POSE_SCORE
            for score in (point.visibility, point.presence)
        )
    )


def coverage(hands: Stream | None, pose: Stream | None) -> dict[str, int]:
    """Count frames per diagnostic, keeping missing tasks out of their denominators."""
    frames = _frames(hands, pose)
    counts = dict.fromkeys(COVERAGE_KEYS, 0)
    counts["frames"] = len(frames)
    gaps = [f.gap_us for f in frames if f.gap_us is not None and f.gap_us > 0]
    counts["min_gap_us"] = min(gaps, default=0)
    counts["max_gap_us"] = max(gaps, default=0)
    counts["gaps"] = sum(delta > MAX_GAP_US for delta in gaps)
    counts["resets"] = sum(b.time_us <= a.time_us for a, b in pairwise(frames))
    if hands is not None:
        counts["hands_frames"] = len(hands.frames)
        counts["primary"] = max(_lengths(hands).values(), default=0)
        for frame in hands.frames:
            observed = _observed(frame)
            counts["both_hands"] += len(observed) == 2
            counts["uncertain_hand"] += any(hand.uncertain for _, hand in observed)
            for slot, _ in observed:
                counts[f"hand_{slot}"] += 1
            # A raw handedness report can swap or be repeated on the same frame.
            for side in {hand.side for _, hand in observed}:
                if side is not None:
                    counts[f"{side}_hand"] += 1
    if pose is not None:
        counts["pose_frames"] = len(pose.frames)
        for frame in pose.frames:
            if not frame.pose:
                continue
            counts["pose"] += 1
            counts["pose_unknown_scores"] += any(
                p.visibility is None or p.presence is None for p in frame.pose
            )
            visible = {
                key: frame.valid[i] and _visible(frame.pose[i]) for key, i in _ANCHORS.items()
            }
            for key, present in visible.items():
                counts[key] += present
            for key, (left, right) in _PAIRS.items():
                counts[key] += visible[left] and visible[right]
    return counts
