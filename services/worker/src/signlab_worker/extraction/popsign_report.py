"""Aggregate verified PopSign observations without retaining clips or emitting identities."""

from .audit import EXPECTED
from .streams import Kind, Stream
from .views import COVERAGE_KEYS, COVERAGE_SCHEMA, coverage

_SPLITS = ("train", "val", "test")


class _Group:
    def __init__(self) -> None:
        self.splits = dict.fromkeys(_SPLITS, 0)
        self.counts = dict.fromkeys(COVERAGE_KEYS, 0)
        self.sizes: dict[Kind, int] = {"hands": 0, "pose": 0}
        self.signers: set[str] = set()
        self.sessions: set[str] = set()
        self.unknown_signer = self.unknown_session = 0
        self.hand_checked = self.pose_checked = 0
        self.usable = self.usable_without_pose = 0
        self.two_hands = self.observed_time_us = 0

    def add(
        self,
        source: dict[str, object],
        split: str,
        counts: dict[str, int],
        elapsed_us: int,
        sizes: dict[Kind, int],
    ) -> None:
        self.splits[split] += 1
        signer, session = source.get("signer_id"), source.get("session_id")
        if isinstance(signer, str) and signer:
            self.signers.add(signer)
        else:
            self.unknown_signer += 1
        if isinstance(session, str) and session:
            self.sessions.add(session)
        else:
            self.unknown_session += 1
        for kind, size in sizes.items():
            self.sizes[kind] += size
        self.observed_time_us += elapsed_us
        for key, value in counts.items():
            if key == "min_gap_us":
                if value:
                    self.counts[key] = min(self.counts[key] or value, value)
            elif key == "max_gap_us":
                self.counts[key] = max(self.counts[key], value)
            else:
                self.counts[key] += value
        self.hand_checked += counts["hands_frames"] > 0
        self.pose_checked += counts["pose_frames"] > 0
        self.two_hands += counts["both_hands"] > 0
        self.usable += counts["primary"] >= 10
        self.usable_without_pose += counts["primary"] >= 10 and counts["pose"] == 0

    def summary(self) -> dict[str, object]:
        clips = sum(self.splits.values())
        counts = self.counts.copy()
        counts["any_hand"] = counts["hand_0"] + counts["hand_1"] - counts["both_hands"]
        return {
            "clips": clips,
            "clips_by_split": self.splits.copy(),
            "signer_count": len(self.signers),
            "session_count": len(self.sessions),
            "unknown_signer_clips": self.unknown_signer,
            "unknown_session_clips": self.unknown_session,
            # Landmarks cannot establish framing, occlusion, or why detection failed.
            "framing_unknown_clips": clips,
            "occlusion_unknown_clips": clips,
            "second_hand_cause_unknown_clips": self.hand_checked - self.two_hands,
            "clips_with_both_hands": self.two_hands,
            "hand_checked": self.hand_checked,
            "pose_checked": self.pose_checked,
            "primary_at_least_10": self.usable,
            "primary_without_pose": self.usable_without_pose,
            "coverage": counts,
            "observed_time_us": self.observed_time_us,
            "stream_bytes": self.sizes.copy(),
            "total_stream_bytes": sum(self.sizes.values()),
        }


class Report:
    """Feed each verified, selected recording once. No classification or sampling here."""

    def __init__(self) -> None:
        self._total = _Group()
        self._by_sign: dict[str, _Group] = {label: _Group() for label in EXPECTED}

    def add(
        self,
        source: dict[str, object],
        streams: dict[Kind, Stream],
        stream_bytes: dict[Kind, int],
    ) -> None:
        label, split = source.get("label"), source.get("split")
        if not isinstance(label, str) or label not in self._by_sign:
            raise ValueError("Unknown PopSign sign")
        if not isinstance(split, str) or split not in _SPLITS:
            raise ValueError("Unknown PopSign split")
        if (
            not streams
            or not streams.keys() <= {"hands", "pose"}
            or streams.keys() != stream_bytes.keys()
            or any(type(n) is not int or n <= 0 for n in stream_bytes.values())
        ):
            raise ValueError("Invalid stream sizes")
        counts = coverage(streams.get("hands"), streams.get("pose"))
        # Count positive source deltas once, including long gaps, never across recordings.
        frames = next(iter(streams.values())).frames
        elapsed_us = sum(frame.gap_us or 0 for frame in frames)
        for group in (self._by_sign[label], self._total):
            group.add(source, split, counts, elapsed_us, stream_bytes)

    def summary(self) -> dict[str, object]:
        return {
            "coverage_schema": COVERAGE_SCHEMA,
            "by_sign": {label: group.summary() for label, group in self._by_sign.items()},
            "total": self._total.summary(),
        }
