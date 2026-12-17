"""Read-only recording reconciliation and aggregate evidence for offline extraction."""

import json
import math
from collections import Counter, defaultdict
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field
from signlab_storage import Artifact, ArtifactStore, StorageError

from .views import COVERAGE_KEYS, COVERAGE_SCHEMA

Sign = Literal["hello", "no", "please", "thank you", "yes"]
EXPECTED: dict[Sign, int] = {"hello": 60, "no": 71, "please": 58, "thank you": 53, "yes": 68}
_UNKNOWN = {"unknown", "unassigned", "missing", "none", "null"}
Token = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")]


def _known(value: str | None) -> bool:
    return value is not None and value.casefold() not in _UNKNOWN


class Clip(BaseModel):
    """A reviewed recording. Approval covers the supplied canonical label as well."""

    model_config = ConfigDict(strict=True, frozen=True, extra="forbid", hide_input_in_errors=True)
    recording_id: Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
    label: Sign
    signer_id: Token | None = None
    session_id: Token | None = None
    permission_id: Token | None = None
    authorized: bool = False
    framing: Literal["complete", "cropped", "unknown"] = "unknown"
    occlusion: Literal["clear", "occluded", "unknown"] = "unknown"
    second_hand: Literal["visible", "absent", "out-of-frame", "undetected", "unknown"] = "unknown"
    handedness: Literal["left", "right", "both", "unknown"] = "unknown"


class Inventory(BaseModel):
    model_config = ConfigDict(strict=True, frozen=True, extra="forbid", hide_input_in_errors=True)
    format: Literal["signlab-extraction-inventory/1"]
    purpose: Literal["development", "synthetic"]
    review_id: Token
    clips: tuple[Clip, ...] = Field(max_length=10_000)


def _unique(pairs: list[tuple[str, object]]) -> dict[str, object]:
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate inventory field")
    return obj


def parse_inventory(raw: bytes) -> Inventory:
    if len(raw) > 8_000_000:
        raise ValueError("Inventory is too large")
    raw = raw.removeprefix(b"\xef\xbb\xbf")
    json.loads(raw, object_pairs_hook=_unique)
    return Inventory.model_validate_json(raw)


def check_authorized(artifact: Artifact, clip: Clip, purpose: str) -> bool:
    """A storage registration alone cannot authorize processing or substitute a permission."""
    return (
        artifact.kind == "recording"
        and artifact.id == clip.recording_id
        and clip.authorized
        and _known(clip.permission_id)
        and artifact.permission_id == clip.permission_id
        and "extraction" in (artifact.permitted_uses or ())
        and (
            (purpose == "development" and artifact.origin in {"licensed", "participant"})
            or (purpose == "synthetic" and artifact.origin == "synthetic")
        )
    )


@dataclass(frozen=True)
class Measurement:
    """One selected source. None means decode status was not established."""

    decoded: bool | None
    elapsed_ms: float
    size_bytes: int
    coverage: dict[str, int]
    failed: bool = False
    cached: bool = False
    partial_cache: bool = False

    def __post_init__(self) -> None:
        if not math.isfinite(self.elapsed_ms) or self.elapsed_ms < 0 or self.size_bytes < 0:
            raise ValueError("Invalid extraction cost")
        if any(
            key not in COVERAGE_KEYS or type(count) is not int or count < 0
            for key, count in self.coverage.items()
        ):
            raise ValueError("Invalid coverage counter")


@dataclass(frozen=True)
class _Entry:
    clip: Clip
    sha256: str | None
    authorized: bool
    exclusion: str | None


@dataclass(frozen=True)
class Audit:
    inventory: Inventory
    _entries: tuple[_Entry, ...]

    @property
    def eligible(self) -> tuple[Clip, ...]:
        return tuple(row.clip for row in self._entries if row.exclusion is None)

    def sample(self, per_sign: int = 1) -> tuple[Clip, ...]:
        """Take the first eligible unique recordings per sign in reviewed inventory order."""
        if per_sign < 1:
            raise ValueError("Sample requires a positive count")
        available = self.eligible
        return tuple(
            clip
            for label in EXPECTED
            for clip in [c for c in available if c.label == label][:per_sign]
        )

    def report(self, measurements: Mapping[str, Measurement] | None = None) -> dict[str, object]:
        results = measurements or {}
        if not results.keys() <= {c.recording_id for c in self.eligible}:
            raise ValueError("Unreviewed extraction result")
        return {
            "format": "signlab-extraction-coverage/1",
            "purpose": self.inventory.purpose,
            "coverage_schema": COVERAGE_SCHEMA,
            "total": _summary(list(self._entries), sum(EXPECTED.values()), results),
            "by_sign": {
                label: _summary([r for r in self._entries if r.clip.label == label], count, results)
                for label, count in EXPECTED.items()
            },
        }


def audit(store: ArtifactStore, inventory: Inventory) -> Audit:
    """Hash-check each named recording. Never decode, register or write during inventory."""
    if not _known(inventory.review_id):
        raise ValueError("Missing inventory review")
    if len({c.recording_id for c in inventory.clips}) != len(inventory.clips):
        raise ValueError("Repeated registration in inventory")

    verified: dict[str, Artifact] = {}
    rejected: dict[str, str] = {}
    identities: dict[str, set[tuple[str, str | None, str | None]]] = defaultdict(set)
    for clip in inventory.clips:
        key = clip.recording_id
        try:
            artifact = store.verify(key)
        except StorageError as error:
            rejected[key] = error.code if error.code in {"changed", "missing"} else "unverified"
            continue
        if artifact.kind != "recording" or artifact.id != key:
            rejected[key] = "not_recording"
            continue
        verified[key] = artifact
        identities[artifact.sha256].add((clip.label, clip.signer_id, clip.session_id))

    entries = []
    selected: set[str] = set()
    for clip in inventory.clips:
        key = clip.recording_id
        if key in rejected:
            entries.append(_Entry(clip, None, False, rejected[key]))
            continue
        artifact = verified[key]
        digest = artifact.sha256
        allowed = check_authorized(artifact, clip, inventory.purpose)
        reason = None
        if not allowed:
            reason = "permission"
        elif not _known(clip.signer_id) or not _known(clip.session_id):
            reason = "missing_groups"
        elif len(identities[digest]) > 1:
            reason = "conflicting_metadata"
        elif digest in selected:
            reason = "duplicate"
        else:
            selected.add(digest)
        entries.append(_Entry(clip, digest, allowed, reason))
    return Audit(inventory, tuple(entries))


def _summary(
    rows: list[_Entry], expected: int, results: Mapping[str, Measurement]
) -> dict[str, object]:
    found = [r for r in rows if r.sha256 is not None]
    eligible = [r.clip for r in rows if r.exclusion is None]
    measured = [results[c.recording_id] for c in eligible if c.recording_id in results]
    checked = [m for m in measured if m.decoded is not None]
    completed = [m for m in checked if m.decoded and not m.failed]
    cold = [m for m in completed if not (m.cached or m.partial_cache)]
    # A verified sibling remains useful on its own even if the requested pair failed.
    retained = [
        m for m in measured if m.coverage.get("hands_frames", 0) or m.coverage.get("pose_frames", 0)
    ]
    hands = [m for m in retained if m.coverage.get("hands_frames", 0) and "primary" in m.coverage]
    usable = [m for m in hands if m.coverage["primary"] >= 10]
    complete_hands = [m for m in hands if m.decoded and not m.failed]
    complete_usable = sum(m.coverage["primary"] >= 10 for m in complete_hands)
    clips = [r.clip for r in found]
    unique = len({r.sha256 for r in found})
    return {
        "expected": expected,
        "listed": len(rows),
        "found": len(found),
        "found_minus_expected": len(found) - expected,
        "unique": unique,
        "duplicates": len(found) - unique,
        "authorized": sum(r.authorized for r in found),
        "eligible": len(eligible),
        "exclusions": dict(Counter(r.exclusion for r in rows if r.exclusion)),
        "signers": len({c.signer_id for c in clips if _known(c.signer_id)}),
        "sessions": len({c.session_id for c in clips if _known(c.session_id)}),
        "unknown_signer": sum(not _known(c.signer_id) for c in clips),
        "unknown_session": sum(not _known(c.session_id) for c in clips),
        "framing": dict(Counter(c.framing for c in clips)),
        "occlusion": dict(Counter(c.occlusion for c in clips)),
        "second_hand": dict(Counter(c.second_hand for c in clips)),
        "handedness": dict(Counter(c.handedness for c in clips)),
        "attempted": len(measured),
        "decode_checked": len(checked),
        "decodable": sum(m.decoded is True for m in checked) if checked else None,
        "failed": sum(m.failed for m in measured),
        "cached": sum(m.cached for m in measured),
        "partial_cache": sum(m.partial_cache for m in measured),
        "completed": len(completed),
        "elapsed_ms": sum(m.elapsed_ms for m in measured) if measured else None,
        "size_bytes": sum(m.size_bytes for m in measured) if measured else None,
        "coverage": _coverage(retained) if retained else None,
        "hand_checked": len(hands),
        "pose_checked": sum(m.coverage.get("pose_frames", 0) > 0 for m in retained),
        "primary_at_least_10": len(usable) if hands else None,
        "primary_without_pose": sum(not m.coverage.get("pose", 0) for m in usable)
        if hands
        else None,
        "estimate": {
            "cold_samples": len(cold),
            "elapsed_ms": (
                round(sum(m.elapsed_ms for m in cold) * len(eligible) / len(cold), 2)
                if cold
                else None
            ),
            "size_bytes": (
                round(sum(m.size_bytes for m in completed) * len(eligible) / len(completed))
                if completed
                else None
            ),
            "primary_at_least_10": (
                round(complete_usable * len(eligible) / len(complete_hands))
                if complete_hands
                else None
            ),
        },
    }


def _coverage(measured: list[Measurement]) -> dict[str, int | None]:
    result: dict[str, int | None] = {}
    for key in COVERAGE_KEYS:
        counts = [m.coverage[key] for m in measured if key in m.coverage]
        if key in {"max_gap_us", "min_gap_us"}:
            intervals = [v for v in counts if v > 0]
            reduce_gap = max if key == "max_gap_us" else min
            result[key] = reduce_gap(intervals) if intervals else None
        else:
            result[key] = sum(counts) if counts else None
    return result
