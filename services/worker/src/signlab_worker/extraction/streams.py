"""Immutable image-space streams. A missing observation never inherits coordinates."""

from __future__ import annotations

from dataclasses import dataclass as record
from dataclasses import replace
from itertools import permutations
from math import dist
from typing import Annotated, Literal, cast

from pydantic import ConfigDict, Field, TypeAdapter
from pydantic.dataclasses import dataclass

STREAM_SCHEMA = "signlab-landmark-stream/1"
Kind = Literal["hands", "pose"]
Score = Annotated[float, Field(ge=0.0, le=1.0)]
_CONFIG = ConfigDict(strict=True, extra="forbid", allow_inf_nan=False, hide_input_in_errors=True)

# Versioned by STREAM_SCHEMA. These gates concern identity association only.
MAX_GAP_US = 100_000
_MAX_MISSING = 2
_MAX_DISTANCE = 0.25
_AMBIGUITY = 0.01
_SIDE_PENALTY = 0.01


@dataclass(config=_CONFIG, frozen=True, slots=True)
class FrameStamp:
    index: Annotated[int, Field(ge=0)]
    time_us: int

    def reset_after(self, previous: FrameStamp | None) -> bool:
        return previous is not None and (
            self.index != previous.index + 1
            or not 0 < self.time_us - previous.time_us <= MAX_GAP_US
        )


@dataclass(config=_CONFIG, frozen=True, slots=True)
class Point:
    """Unmirrored normalized image x/y, z in image-width units, positive away.

    The z origin is the wrist for each hand and the hip midpoint for pose.
    Landmarks outside the frame remain out of bounds. Scores can be unavailable.
    """

    x: float
    y: float
    z: float
    visibility: Score | None = None
    presence: Score | None = None


@dataclass(config=_CONFIG, frozen=True, slots=True)
class Hand:
    """Raw reported side and score are distinct from the assigned track identity."""

    points: Annotated[tuple[Point, ...], Field(min_length=21, max_length=21)]
    side: str | None = None
    confidence: Score | None = None
    track_id: Annotated[int, Field(ge=1)] | None = None
    uncertain: bool = False

    def __post_init__(self) -> None:
        if self.side not in (None, "left", "right"):
            raise ValueError("Unknown hand side")


Slots = tuple[Hand | None, Hand | None]
Detections = tuple[Hand, ...] | tuple[Point, ...]


@dataclass(config=_CONFIG, frozen=True, slots=True)
class Frame:
    stamp: FrameStamp
    gap_us: int | None
    reset: bool
    hands: Slots
    pose: tuple[Point, ...]
    valid: tuple[bool, ...]

    @property
    def index(self) -> int:
        return self.stamp.index

    @property
    def time_us(self) -> int:
        return self.stamp.time_us


def _mask(kind: Kind, hands: Slots, pose: tuple[Point, ...]) -> tuple[bool, ...]:
    # This is a presence mask. Quality filtering belongs to the consuming plan.
    if kind == "pose":
        if len(pose) not in (0, 33) or any(hands):
            raise ValueError("Expected one full pose or no pose")
        return (bool(pose),) * 33
    if pose:
        raise ValueError("Pose in hand stream")
    return (hands[0] is not None,) * 21 + (hands[1] is not None,) * 21


def _gap(stamp: FrameStamp, previous: FrameStamp | None) -> int | None:
    if previous is None:
        return None
    if stamp.index <= previous.index:
        raise ValueError("Frame indices must increase")
    elapsed = stamp.time_us - previous.time_us
    return elapsed if elapsed > 0 else None


def _expired(stamp: FrameStamp, last: FrameStamp) -> bool:
    return stamp.time_us - last.time_us > MAX_GAP_US or stamp.index - last.index > _MAX_MISSING + 1


@dataclass(config=_CONFIG, frozen=True, slots=True)
class Stream:
    kind: Kind
    frames: tuple[Frame, ...]
    schema: Literal["signlab-landmark-stream/1"] = "signlab-landmark-stream/1"

    def __post_init__(self) -> None:
        if not self.frames:
            raise ValueError("Empty source timeline")
        previous: FrameStamp | None = None
        last_seen: dict[int, tuple[int, FrameStamp]] = {}
        latest_id = 0
        for frame in self.frames:
            stamp = frame.stamp
            if frame.gap_us != _gap(stamp, previous) or frame.reset != stamp.reset_after(previous):
                raise ValueError("Invalid source timing")
            if frame.valid != _mask(self.kind, frame.hands, frame.pose):
                raise ValueError("Invalid landmark mask")
            if frame.reset:
                last_seen.clear()
            for slot, hand in enumerate(frame.hands):
                if hand is None:
                    continue
                key = hand.track_id
                if key is None:
                    raise ValueError("Untracked hand")
                if key <= latest_id:
                    last = last_seen.get(slot)
                    if last is None or key != last[0] or _expired(stamp, last[1]):
                        raise ValueError("Reused hand identity")
                latest_id = max(key, latest_id)
                last_seen[slot] = key, stamp
            previous = stamp

    def to_bytes(self) -> bytes:
        return _CODEC.dump_json(self)

    @classmethod
    def from_bytes(cls, raw: bytes) -> Stream:
        stream = _CODEC.validate_json(raw)
        # Reject missing default fields, duplicate keys and noncanonical encodings.
        if stream.to_bytes() != raw:
            raise ValueError("Invalid stream encoding")
        return stream


_CODEC = TypeAdapter(Stream)


def _geometry(hand: Hand) -> tuple[float, ...]:
    wrist = hand.points[0]
    palm = [hand.points[i] for i in (0, 5, 9, 13, 17)]
    return (
        wrist.x,
        wrist.y,
        wrist.z,
        sum(p.x for p in palm) / 5,
        sum(p.y for p in palm) / 5,
        sum(p.z for p in palm) / 5,
    )


@record(frozen=True)
class _Track:
    stamp: FrameStamp
    hand: Hand
    previous: tuple[FrameStamp, Hand] | None

    def cost(self, stamp: FrameStamp, hand: Hand) -> float | None:
        # Predict position only to associate observations. Never emit predictions.
        last = _geometry(self.hand)
        current = _geometry(hand)
        target = last
        if self.previous:
            earlier, prior = self.previous
            scale = min(
                2.0, (stamp.time_us - self.stamp.time_us) / (self.stamp.time_us - earlier.time_us)
            )
            target = tuple(
                x + (x - old) * scale for x, old in zip(last, _geometry(prior), strict=True)
            )
        spatial = 0.75 * dist(target, current) ** 2 + 0.25 * dist(last, current) ** 2
        if spatial > _MAX_DISTANCE:
            return None
        if self.hand.side and hand.side and self.hand.side != hand.side:
            spatial += _SIDE_PENALTY * min(self.hand.confidence or 0.0, hand.confidence or 0.0)
        return spatial


class _Tracker:
    def __init__(self) -> None:
        self.active: dict[int, _Track] = {}
        self.next_id = 1

    def update(self, stamp: FrameStamp, detections: tuple[Hand, ...]) -> Slots:
        if len(detections) > 2 or any(h.track_id is not None or h.uncertain for h in detections):
            raise ValueError("Expected up to two raw hands")
        self.active = {i: t for i, t in self.active.items() if not _expired(stamp, t.stamp)}
        observed = sorted(detections, key=lambda h: (_geometry(h), h.side or ""))
        costs = {
            (slot, j): track.cost(stamp, h)
            for slot, track in self.active.items()
            for j, h in enumerate(observed)
        }

        # Enumerate at most two assignments. Prefer continuing existing tracks, then
        # smaller motion error, then taking a free slot over evicting an unseen hand.
        def rank(slots: tuple[int, ...]) -> tuple[int, float, int]:
            distances = [costs.get((slot, j)) for j, slot in enumerate(slots)]
            return (
                distances.count(None),
                sum(d for d in distances if d is not None),
                sum(slot in self.active for slot in slots),
            )

        choices = sorted(permutations((0, 1), len(observed)), key=rank)
        selected = choices[0]
        uncertain = False
        if len(choices) == 2 and self.active:
            a, b = rank(selected), rank(choices[1])
            uncertain = a[0] < len(observed) and a[0] == b[0] and abs(a[1] - b[1]) <= _AMBIGUITY
        assigned: list[Hand | None] = [None, None]
        for j, slot in sorted(enumerate(selected), key=lambda item: item[1]):
            hand = observed[j]
            previous = None
            if costs.get((slot, j)) is not None:
                track = self.active[slot]
                previous = track.stamp, track.hand
                key = track.hand.track_id
            else:
                key = self.next_id
                self.next_id += 1
            tracked = replace(hand, track_id=key, uncertain=uncertain)
            assigned[slot] = tracked
            self.active[slot] = _Track(stamp, tracked, previous)
        return assigned[0], assigned[1]


class StreamBuilder:
    """One private stream per task. Every decoded frame contributes a row."""

    def __init__(self, kind: Kind) -> None:
        if kind not in ("hands", "pose"):
            raise ValueError("Unknown landmark stream")
        self.kind = kind
        self._frames: list[Frame] = []
        self._tracker = _Tracker()

    def add(self, stamp: FrameStamp, detections: Detections) -> None:
        previous = self._frames[-1].stamp if self._frames else None
        gap, reset = _gap(stamp, previous), stamp.reset_after(previous)
        hands: Slots = (None, None)
        pose: tuple[Point, ...] = ()
        if self.kind == "hands":
            if not all(isinstance(h, Hand) for h in detections):
                raise ValueError("Expected hand detections")
            if reset:
                self._tracker.active.clear()
            hands = self._tracker.update(stamp, cast(tuple[Hand, ...], detections))
        else:
            if not all(isinstance(p, Point) for p in detections):
                raise ValueError("Expected pose detections")
            pose = cast(tuple[Point, ...], detections)
        self._frames.append(Frame(stamp, gap, reset, hands, pose, _mask(self.kind, hands, pose)))

    def finish(self) -> Stream:
        return Stream(self.kind, tuple(self._frames))
