"""Validate the entire development split before opening a single landmark artifact."""

import hashlib
import re
from collections.abc import Callable
from dataclasses import dataclass
from io import BytesIO
from typing import Annotated, Literal

import numpy as np
from numpy.typing import NDArray
from pydantic import BaseModel, ConfigDict, Field

from signlab_worker.desktop_preprocessing import DesktopVersion, FloatArray, preprocess_desktop

LABELS = ("hello", "no", "please", "thank you", "yes")
Identifier = Annotated[str, Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$")]
Partition = Literal["train", "validation"]
Examples = tuple[FloatArray, NDArray[np.int64]]
MAX_ARTIFACT_BYTES = 2 * 1024 * 1024


class Sample(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True)

    artifact_id: Identifier
    sha256: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
    label: str
    partition: Partition
    signer_id: Identifier
    session_id: Identifier | None
    recording_id: Identifier


class Manifest(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True)

    format: Literal["signlab-desktop-training/1", "signlab-desktop-popsign/1"]
    dataset_id: Identifier
    split_id: Identifier
    purpose: Literal["development"]
    plan: str
    label_order: tuple[str, ...]
    samples: Annotated[tuple[Sample, ...], Field(min_length=10, max_length=10000)]


@dataclass(frozen=True)
class Prepared:
    dataset_id: str
    train: Examples
    validation: Examples


def _check_split(manifest: Manifest) -> None:
    if manifest.label_order != LABELS:
        raise ValueError("Unexpected label order")
    signer_only = manifest.format == "signlab-desktop-popsign/1"
    if signer_only:
        if (
            manifest.split_id != "popsign-signer-v1"
            or not re.fullmatch(r"popsign-[0-9a-f]{64}", manifest.dataset_id)
            or any(
                s.session_id is not None
                or not re.fullmatch(r"participant_[0-9a-f]{32}", s.signer_id)
                or not re.fullmatch(r"[0-9a-f]{64}", s.recording_id)
                or not re.fullmatch(r"[0-9a-f]{64}", s.artifact_id)
                for s in manifest.samples
            )
        ):
            raise ValueError("Invalid PopSign signer grouping")
    elif any(s.session_id is None for s in manifest.samples):
        raise ValueError("Explicit session groups required")
    for field in ("artifact_id", "sha256"):
        if len({getattr(row, field) for row in manifest.samples}) != len(manifest.samples):
            raise ValueError("Duplicate artifact or content")
    train = [s for s in manifest.samples if s.partition == "train"]
    validation = [s for s in manifest.samples if s.partition == "validation"]
    if any({s.label for s in rows} != set(LABELS) for rows in (train, validation)):
        raise ValueError("Each partition must have exactly the five supported classes")
    for group in ("signer_id", "session_id", "recording_id"):
        if signer_only and group == "session_id":
            continue
        used = {getattr(s, group) for s in train}
        if any(getattr(s, group) in used for s in validation):
            raise ValueError("Group appears in both partitions")


def _observations(raw: bytes, digest: str) -> FloatArray:
    if len(raw) > MAX_ARTIFACT_BYTES or hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError("Invalid landmark artifact size or hash")
    # Validate the byte count before allocating anything based on a file-supplied shape.
    stream = BytesIO(raw)
    match np.lib.format.read_magic(stream):
        case (1, 0):
            shape, fortran, dtype = np.lib.format.read_array_header_1_0(stream)
        case (2, 0):
            shape, fortran, dtype = np.lib.format.read_array_header_2_0(stream)
        case _:
            raise ValueError("Expected NPY v1 or v2")
    if dtype != np.float32 or shape[1:] != (21, 3) or len(raw) - stream.tell() != shape[0] * 63 * 4:
        raise ValueError("Expected raw float32 hand observations")
    array = np.frombuffer(raw, dtype=np.float32, offset=stream.tell())
    return array.reshape(shape, order="F" if fortran else "C")


def prepare(
    manifest: bytes,
    *,
    plan: DesktopVersion,
    split: str,
    read: Callable[[str], bytes],
    check_cancelled: Callable[[], None],
) -> Prepared:
    """Consume verified raw observations only. No cache, padding or implicit split fallback."""
    spec = Manifest.model_validate_json(manifest)
    if spec.plan != f"signlab-desktop-preprocessing/{plan[1:]}" or spec.split_id != split:
        raise ValueError("Unexpected plan or split")
    _check_split(spec)
    observed: set[bytes] = set()

    def load(partition: Partition) -> Examples:
        rows = [s for s in spec.samples if s.partition == partition]
        features = np.empty((len(rows), 30, 126), dtype=np.float32)
        targets = np.empty(len(rows), dtype=np.int64)
        for i, sample in enumerate(rows):
            check_cancelled()
            raw = _observations(read(sample.artifact_id), sample.sha256)
            # Headers and memory order can differ even when the observations are identical.
            fingerprint = hashlib.sha256(raw.tobytes()).digest()
            if fingerprint in observed:
                raise ValueError("Duplicate observations")
            observed.add(fingerprint)
            features[i] = preprocess_desktop(raw, version=plan)
            targets[i] = LABELS.index(sample.label)
        return features, targets

    return Prepared(spec.dataset_id, load("train"), load("validation"))
