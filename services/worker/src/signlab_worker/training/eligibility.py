"""Verify one private development split and derive both training plans from it."""

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated, Literal

import numpy as np
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

from .example import write_example
from .inputs import (
    LABELS,
    MAX_ARTIFACT_BYTES,
    Identifier,
    Manifest,
    Sample,
    _check_split,
    _observations,
)

MIN_OBSERVATIONS = 10
_PARTITIONS = ("train", "validation")
_GROUPS = ("signer_id", "session_id", "recording_id")
_ID = TypeAdapter(Identifier)
_UNKNOWN = {"unknown", "unassigned", "none", "null", "missing"}


class ReviewedSample(Sample):
    """A single, already selected hand track with reviewed permission and parent links."""

    source_manifest_sha256: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
    origin: Literal["licensed", "participant"]
    permission_id: Identifier
    permitted_use: Literal["training"]
    route: Literal["raw-hand", "primary-hand"]
    pose: Literal["present", "missing"] | None = None


class Development(BaseModel):
    """A reviewed projection, never a full video inventory or a sealed dataset."""

    model_config = ConfigDict(strict=True, extra="forbid", frozen=True)

    format: Literal["signlab-centering-development/1", "signlab-centering-popsign/1"]
    dataset_id: Identifier
    split_id: Identifier
    review_id: Identifier
    purpose: Literal["development"]
    label_order: tuple[str, ...]
    samples: Annotated[tuple[ReviewedSample, ...], Field(min_length=10, max_length=10000)]


@dataclass(frozen=True)
class Audit:
    v1: Manifest
    v2: Manifest
    receipt: dict[str, object]
    mode: Literal["synthetic", "development"]
    groups: dict[str, set[str]]


def read_bounded(path: Path, limit: int) -> bytes:
    if (
        path.is_symlink()
        or path.is_junction()
        or not path.is_file()
        or path.resolve().parent != path.parent.resolve()
    ):
        raise ValueError("Invalid input file")
    with path.open("rb") as handle:
        raw = handle.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("Input exceeds size limit")
    return raw


def read_local(root: Path, artifact_id: str) -> bytes:
    """Read a bounded artifact by ID only, with verification in the training input parser."""
    key = _ID.validate_python(artifact_id, strict=True)
    return read_bounded(root / f"{key}.npy", MAX_ARTIFACT_BYTES)


def _projection(source: Development | Manifest) -> Manifest:
    if isinstance(source, Manifest):
        # The unreviewed #65 format is for the generated fixture only. A dataset
        # renamed synthetic-1 must not bypass the permission and provenance checks.
        if source.dataset_id != "synthetic-1":
            raise ValueError("A reviewed development projection is required")
        with TemporaryDirectory() as directory:
            path = write_example(Path(directory) / "fixture", "v1")
            fixture = Manifest.model_validate_json(path.read_bytes())
        if source.plan not in (
            "signlab-desktop-preprocessing/1",
            "signlab-desktop-preprocessing/2",
        ):
            raise ValueError("Unexpected example plan")
        if source.model_copy(update={"plan": fixture.plan}) != fixture:
            raise ValueError("Unexpected synthetic fixture")
        return fixture

    if source.dataset_id == "synthetic-1":
        raise ValueError("Reserved dataset ID")
    if source.review_id.casefold() in _UNKNOWN:
        raise ValueError("Unverified review")
    signer_only = source.format == "signlab-centering-popsign/1"
    if signer_only:
        selection = source.dataset_id.removeprefix("popsign-")
        if source.review_id != _hash([selection, [s.model_dump() for s in source.samples]]):
            raise ValueError("PopSign review does not match the selected clips")
    for row in source.samples:
        if signer_only and (
            row.origin != "licensed"
            or row.permission_id != "popsign-cc-by-4"
            or row.route != "primary-hand"
            or row.source_manifest_sha256 != row.artifact_id
        ):
            raise ValueError("Invalid PopSign training review")
        if row.permission_id.casefold() in _UNKNOWN:
            raise ValueError("Unverified permission")
        if (row.route == "primary-hand") != (row.pose is not None):
            raise ValueError("Pose coverage belongs to the primary-hand projection only")
        for key in _GROUPS:
            value = getattr(row, key)
            if signer_only and key == "session_id" and value is None:
                continue
            if value is None or value.casefold() in _UNKNOWN:
                raise ValueError("Unverified group")

    fields = set(Sample.model_fields)
    return Manifest(
        format="signlab-desktop-popsign/1" if signer_only else "signlab-desktop-training/1",
        dataset_id=source.dataset_id,
        split_id=source.split_id,
        plan="signlab-desktop-preprocessing/1",
        purpose=source.purpose,
        label_order=source.label_order,
        samples=tuple(Sample.model_validate(s.model_dump(include=fields)) for s in source.samples),
    )


def _hash(value: object) -> str:
    data = json.dumps(value, allow_nan=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


def _unique_fields(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate metadata field")
    return result


def audit(manifest: Path, *, split: str) -> Audit:
    """Reject unsafe metadata before opening clips. Apply exclusions once for both arms."""
    raw = read_bounded(manifest, 8_000_000)
    # Do not allow a repeated JSON key to override a partition or permission.
    fields = json.loads(raw, object_pairs_hook=_unique_fields)
    source: Development | Manifest
    if isinstance(fields, dict) and fields.get("format") in (
        "signlab-centering-development/1",
        "signlab-centering-popsign/1",
    ):
        source = Development.model_validate_json(raw)
    else:
        source = Manifest.model_validate_json(raw)
    if source.split_id != split:
        raise ValueError("Unexpected split")
    base = _projection(source)
    _check_split(base)

    by_class = {
        label: {
            p: {"total": 0, "eligible": 0, "too_short": 0, "eligible_without_pose": 0}
            for p in _PARTITIONS
        }
        for label in LABELS
    }
    seen: set[bytes] = set()
    eligible: list[Sample] = []
    origins: dict[str, int] = {}
    routes: dict[str, int] = {}
    for item, row in zip(source.samples, base.samples, strict=True):
        observations = _observations(read_local(manifest.parent, row.artifact_id), row.sha256)
        if not np.isfinite(observations).all():
            raise ValueError("Nonfinite hand landmarks")
        # Cover re-encoded clips and duplicates among short or excluded inputs.
        normalized = np.where(observations == 0, np.float32(0), observations)
        fingerprint = hashlib.sha256(normalized.tobytes()).digest()
        if fingerprint in seen:
            raise ValueError("Duplicate observations")
        seen.add(fingerprint)
        counts = by_class[row.label][row.partition]
        counts["total"] += 1
        if len(observations) < MIN_OBSERVATIONS:
            counts["too_short"] += 1
            continue
        counts["eligible"] += 1
        eligible.append(row)
        if isinstance(item, ReviewedSample):
            origins[item.origin] = origins.get(item.origin, 0) + 1
            routes[item.route] = routes.get(item.route, 0) + 1
            if item.pose == "missing":
                counts["eligible_without_pose"] += 1

    v1 = base.model_copy(update={"samples": tuple(eligible)})
    _check_split(v1)  # The ten-frame rule may have emptied a validation class.
    v2 = v1.model_copy(update={"plan": "signlab-desktop-preprocessing/2"})
    receipt: dict[str, object] = {
        "format": "signlab-centering-receipt/1",
        "dataset_id": base.dataset_id,
        "split_id": base.split_id,
        "source_sha256": hashlib.sha256(raw).hexdigest(),
        "split_sha256": _hash(
            [
                (s.artifact_id, s.partition, s.signer_id, s.session_id, s.recording_id)
                for s in base.samples
            ]
        ),
        "eligible_sha256": _hash([s.model_dump() for s in eligible]),
        "minimum_observations": MIN_OBSERVATIONS,
        "by_class": by_class,
        "eligible_groups": {
            p: {
                key: len({getattr(s, key) for s in eligible if s.partition == p} - {None})
                for key in _GROUPS
            }
            for p in _PARTITIONS
        },
        "eligible_by_origin": origins,
        "eligible_by_route": routes,
    }
    groups = {key: {getattr(s, key) for s in base.samples} - {None} for key in _GROUPS}
    if isinstance(source, Development):
        receipt["review_id"] = source.review_id
        if source.format == "signlab-centering-popsign/1":
            receipt["grouping"] = {
                "rule": "popsign-signer-v1",
                "unknown_session_clips": len(base.samples),
                "recording_unit": "provider clip",
                "parent_session_links": "unknown",
                "basis": "Single-signer sessions grouped conservatively by provider signer.",
                "scope": "development only, provider train and val",
                "license": "https://creativecommons.org/licenses/by/4.0/",
                "permission_id": "popsign-cc-by-4",
            }
        return Audit(v1, v2, receipt, "development", groups)
    return Audit(v1, v2, receipt, "synthetic", groups)
