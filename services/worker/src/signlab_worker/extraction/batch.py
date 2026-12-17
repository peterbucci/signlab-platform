"""Sample first, then publish a complete collection of verified per-recording indexes."""

from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from typing import Literal

from signlab_storage import ArtifactStore, StorageError
from signlab_storage.records import digest

from .audit import EXPECTED, Audit, Clip, Measurement
from .pipeline import (
    KINDS,
    Decoder,
    Task,
    load_clip,
    publish_index,
    read_index,
    run_clip,
    task_specs,
)
from .streams import STREAM_SCHEMA, Kind, Stream
from .views import COVERAGE_SCHEMA

COLLECTION = "signlab-landmark-collection/1"
Factory = Callable[[], Mapping[Kind, Task]]


@dataclass(frozen=True)
class Batch:
    version: str | None
    report: dict[str, object]


def _selection(review: Audit) -> dict[str, object]:
    return {
        "review_sha256": digest(review.inventory.model_dump(mode="json")),
        "eligible_sha256": digest([c.recording_id for c in review.eligible]),
        "stream_schema": STREAM_SCHEMA,
        "coverage_schema": COVERAGE_SCHEMA,
    }


def open_collection(
    store: ArtifactStore, review: Audit, version: str
) -> Iterator[tuple[Clip, dict[Kind, Stream]]]:
    """Resolve the stream references in reviewed source order, one recording at a time."""
    index = read_index(store, version, COLLECTION)
    if index["selection"] != _selection(review):
        raise ValueError("Collection and review differ")
    refs = index["clips"]
    if not isinstance(refs, dict):
        raise StorageError("invalid_metadata")
    for clip in review.eligible:
        if clip.recording_id in refs:
            clip_version = refs[clip.recording_id]
            meta = read_index(store, clip_version, "signlab-landmark-clip/1")
            source = meta["source"]
            if not isinstance(source, dict) or source.get("recording_id") != clip.recording_id:
                raise StorageError("invalid_source")
            yield clip, load_clip(store, clip_version)


def _check_sample(
    store: ArtifactStore, version: str, review: Audit, request: dict[str, object]
) -> None:
    index = read_index(store, version, COLLECTION)
    if index["phase"] != "sample" or index["request"] != request:
        raise ValueError("Sample used a different extraction setup")
    represented = {clip.label for clip, _ in open_collection(store, review, version)}
    if represented != set(EXPECTED):
        raise ValueError("A complete feasibility sample from every sign is required")


def run_batch(
    store: ArtifactStore,
    review: Audit,
    factory: Factory,
    *,
    decoder: Decoder,
    decoder_spec: dict[str, object],
    phase: Literal["sample", "extract"],
    per_sign: int = 1,
    sample_version: str | None = None,
) -> Batch:
    if phase not in ("sample", "extract") or (phase == "extract") != bool(sample_version):
        raise ValueError("Full extraction requires a verified sample")
    selection = _selection(review)
    specs = task_specs(factory())
    request: dict[str, object] = {"decoder": decoder_spec, "tasks": specs}
    if sample_version:
        _check_sample(store, sample_version, review, request)
    selected = review.sample(per_sign) if phase == "sample" else review.eligible
    refs: dict[str, str] = {}
    measured: dict[str, Measurement] = {}
    calls = dict.fromkeys(KINDS, 0)
    decoded = 0
    warnings = set()
    if len(review.eligible) < len(review.inventory.clips):
        warnings.add("excluded-recordings")
    if {c.label for c in selected} != set(EXPECTED):
        warnings.add("missing-signs")
    for clip in selected:
        if clip.framing != "complete" or clip.occlusion != "clear":
            warnings.add("limited-or-unknown-framing")
        tasks = factory()
        if task_specs(tasks) != specs:
            raise ValueError("Task identity changed during extraction")
        outcome = run_clip(store, review, clip, tasks, decoder=decoder, decoder_spec=decoder_spec)
        measured[clip.recording_id] = outcome.measurement
        if outcome.version:
            refs[clip.recording_id] = outcome.version
        counts = outcome.measurement.coverage
        if "hands" in tasks and counts["primary"] < 10:
            warnings.add("insufficient-primary-hand")
        if "pose" in tasks and not counts["pose"]:
            warnings.add("pose-unavailable-or-undetected")
        for kind in KINDS:
            calls[kind] += outcome.calls[kind]
        decoded += outcome.decoded_frames

    version = None
    if selected and len(refs) == len(selected):
        version = publish_index(
            store,
            {
                "format": COLLECTION,
                "selection": selection,
                "request": request,
                "phase": phase,
                "sample_version": sample_version,
                "clips": refs,
            },
        )
    report = review.report(measured)
    report.update(
        phase=phase,
        streams=sorted(specs),
        decoded_frames=decoded,
        detector_calls=calls,
        ready_for_full_pass=phase == "sample" and bool(version) and "missing-signs" not in warnings,
        warnings=sorted(warnings),
        status="complete" if version else "incomplete",
    )
    return Batch(version, report)
