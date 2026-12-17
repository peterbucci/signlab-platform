"""A development-only membership contract shared across model and feature comparisons."""

import hashlib
import json
from collections import Counter
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from .inputs import UNKNOWN, Identifier, Manifest, Partition, Sample, unique_fields

Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
GROUPS = ("signer_id", "session_id", "recording_id")


def _canonical(value: object) -> bytes:
    return json.dumps(value, allow_nan=False, sort_keys=True, separators=(",", ":")).encode()


def digest_json(value: object) -> str:
    return hashlib.sha256(_canonical(value)).hexdigest()


class _Frozen(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True, hide_input_in_errors=True)


class Reservation(_Frozen):
    """Review metadata only. No path, label, prediction or loader for held-out sources."""

    role: Literal["detector-tuning", "confirmation", "sealed", "quarantine"]
    signer_id: Identifier
    session_id: Identifier
    recording_id: Identifier
    sha256: Digest


def check_reservations(samples: tuple[Sample, ...], reserved: tuple[Reservation, ...]) -> None:
    """Check the full inventory, including short clips, before reading any landmarks."""
    roles: dict[str, dict[str, str]] = {
        key: {getattr(s, key): s.partition for s in samples} for key in GROUPS
    }
    seen = {s.sha256 for s in samples}
    parents: dict[str, tuple[str, str]] = {}
    for row in reserved:
        identity = (row.signer_id, row.session_id)
        if parents.setdefault(row.recording_id, identity) != identity:
            raise ValueError("Conflicting reserved recording identity")
        if row.sha256 in seen:
            raise ValueError("Duplicate reserved content")
        seen.add(row.sha256)
        for key in GROUPS:
            group = getattr(row, key)
            if group.casefold() in UNKNOWN or roles[key].setdefault(group, row.role) != row.role:
                raise ValueError("Unverified or overlapping reserved group")


class Member(_Frozen):
    """Opaque identities stay stable when the feature layout or model changes."""

    clip: Digest
    recording: Digest
    partition: Partition
    origin: Literal["participant", "licensed", "synthetic"]
    exclusion: Literal["too-short"] | None


class SplitReceipt(_Frozen):
    """Private sidecar. Hash the full reviewed inventory, including all exclusions."""

    format: Literal["signlab-split/1"] = "signlab-split/1"
    scope: Literal["development-only", "synthetic"]
    context_sha256: Digest
    source_sha256: Digest
    eligible_sha256: Digest
    validation_sha256: Digest
    grouping: Literal["explicit", "popsign-signer-v1"]
    unknown_sessions: int
    members: tuple[Member, ...]
    reservations: tuple[tuple[str, int], ...]
    counts: tuple[tuple[str, int], ...]
    normalization: Literal["per-clip"] = "per-clip"

    def canonical(self) -> bytes:
        return _canonical(self.model_dump())

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.canonical()).hexdigest()

    def require_arm(self, manifest: Manifest) -> None:
        """Compare raw examples before any detector, feature or model transformation."""
        if self.context_sha256 != _context(manifest) or self.eligible_sha256 != digest_json(
            [s.model_dump() for s in manifest.samples]
        ):
            raise ValueError("Arm differs from frozen split")

    @classmethod
    def verified(cls, raw: bytes, expected: str) -> "SplitReceipt":
        json.loads(raw, object_pairs_hook=unique_fields)
        receipt = cls.model_validate_json(raw)
        if receipt.sha256 != expected or raw != receipt.canonical():
            raise ValueError("Changed split receipt")
        return receipt


def _context(manifest: Manifest) -> str:
    # Feature plan is intentionally separate. Each run checks its own plan and byte pin.
    return digest_json(manifest.model_dump(exclude={"plan", "samples"}))


def freeze(
    inventory: Manifest,
    eligible: Manifest,
    *,
    source_sha256: str,
    origins: dict[str, str],
    reserved: tuple[Reservation, ...],
) -> SplitReceipt:
    """Build one ordered receipt from an audited inventory and its shared eligible subset."""
    kept = {s.artifact_id for s in eligible.samples}
    if tuple(s for s in inventory.samples if s.artifact_id in kept) != eligible.samples:
        raise ValueError("Eligibility changed source assignments or order")
    members = tuple(
        Member.model_validate(
            {
                "clip": digest_json(["clip", s.artifact_id]),
                "recording": digest_json(["recording", s.recording_id]),
                "partition": s.partition,
                "origin": origins[s.artifact_id],
                "exclusion": None if s.artifact_id in kept else "too-short",
            }
        )
        for s in inventory.samples
    )
    counts = Counter(m.exclusion or m.partition for m in members)
    return SplitReceipt(
        scope="synthetic" if inventory.dataset_id == "synthetic-1" else "development-only",
        context_sha256=_context(inventory),
        source_sha256=source_sha256,
        eligible_sha256=digest_json([s.model_dump() for s in eligible.samples]),
        validation_sha256=digest_json(
            [s.model_dump() for s in eligible.samples if s.partition == "validation"]
        ),
        grouping="popsign-signer-v1"
        if inventory.format == "signlab-desktop-popsign/1"
        else "explicit",
        unknown_sessions=sum(s.session_id is None for s in inventory.samples),
        members=members,
        reservations=tuple(sorted(Counter(r.role for r in reserved).items())),
        counts=tuple(sorted(counts.items())),
    )
