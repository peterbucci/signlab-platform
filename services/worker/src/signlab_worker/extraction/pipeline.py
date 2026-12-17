"""Verify, extract and atomically link independent raw streams in private storage."""

from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from time import perf_counter_ns
from typing import Literal, Protocol

from signlab_storage import ArtifactStore, Dataset, StorageError
from signlab_storage.records import check_id, digest, encode

from .audit import Audit, Clip, Measurement, check_authorized
from .runtime import RGB
from .streams import STREAM_SCHEMA, Detections, FrameStamp, Kind, Stream, StreamBuilder
from .views import coverage

KINDS: tuple[Kind, ...] = ("hands", "pose")
State = Literal["unrequested", "cached", "extracted", "failed"]
Decoder = Callable[[bytes], Iterator[tuple[FrameStamp, RGB]]]
_NATIVE_ERRORS = (
    ImportError,
    OSError,
    EOFError,
    ArithmeticError,
    RuntimeError,
    TypeError,
    ValueError,
    SystemError,
)


class Task(Protocol):
    """A fresh, lazy VIDEO task owned by one recording."""

    def identity(self) -> dict[str, object]: ...
    def detect(self, stamp: FrameStamp, rgb: RGB) -> Detections: ...
    def close(self) -> None: ...


@dataclass(frozen=True)
class Outcome:
    version: str | None
    states: dict[Kind, State]
    measurement: Measurement
    calls: dict[Kind, int]
    decoded_frames: int


def task_specs(tasks: Mapping[Kind, Task]) -> dict[Kind, dict[str, object]]:
    if not tasks or not tasks.keys() <= set(KINDS):
        raise ValueError("Choose hands, pose or both")
    specs = {}
    for kind, task in tasks.items():
        spec = task.identity()
        sha = spec.get("task_sha256")
        if (
            spec.get("kind") != kind
            or not isinstance(sha, str)
            or not spec.get("schema")
            or "runtime" not in spec
            or "settings" not in spec
        ):
            raise ValueError("Incomplete task identity")
        check_id(sha)
        specs[kind] = spec
    return specs


def publish_index(store: ArtifactStore, inputs: dict[str, object]) -> str:
    """A deterministic, verified index. Never include volatile times or cache hits."""
    version = digest(inputs)
    payload = encode(inputs)
    entry = store.manifest(version) or store.commit(inputs, [payload])
    if entry.version != version or store.read(entry.output.id) != payload:
        raise StorageError("changed")
    return version


def read_index(store: ArtifactStore, version: str, schema: str) -> dict[str, object]:
    entry = store.manifest(version)
    if entry is None:
        raise StorageError("missing")
    if (
        entry.inputs.get("format") != schema
        or digest(entry.inputs) != version
        or store.read(entry.output.id) != encode(entry.inputs)
    ):
        raise StorageError("changed")
    return entry.inputs


def _read_stream(store: ArtifactStore, entry: Dataset, kind: Kind) -> Stream:
    stream = Stream.from_bytes(store.read(entry.output.id))
    if stream.kind != kind or entry.inputs.get("schema") != STREAM_SCHEMA:
        raise StorageError("incompatible_stream")
    return stream


def load_clip(store: ArtifactStore, version: str) -> dict[Kind, Stream]:
    """Reopen a complete private index for feature plans without a tracker or decoder."""
    index = read_index(store, version, "signlab-landmark-clip/1")
    source, streams = index["source"], index["streams"]
    if not isinstance(source, dict) or not isinstance(streams, dict) or not streams:
        raise StorageError("invalid_metadata")
    if store.verify(source["recording_id"]).sha256 != source["sha256"]:
        raise StorageError("changed")
    loaded: dict[Kind, Stream] = {}
    for kind in KINDS:
        if kind not in streams:
            continue
        entry = store.manifest(streams[kind])
        if entry is None or entry.inputs.get("source") != source:
            raise StorageError("invalid_source")
        loaded[kind] = _read_stream(store, entry, kind)
    if loaded.keys() != streams.keys():
        raise StorageError("incompatible_stream")
    coverage(loaded.get("hands"), loaded.get("pose"))
    return loaded


def _track(
    raw: bytes,
    decoder: Decoder,
    pending: dict[Kind, StreamBuilder],
    tasks: Mapping[Kind, Task],
    calls: dict[Kind, int],
) -> tuple[int, bool]:
    decoded = 0
    try:
        for stamp, rgb in decoder(raw):
            if stamp.index != decoded:
                raise ValueError("Nonconsecutive decoded frame")
            decoded += 1
            for kind in list(pending):
                try:
                    calls[kind] += 1
                    pending[kind].add(stamp, tasks[kind].detect(stamp, rgb))
                except _NATIVE_ERRORS:
                    # A task failure invalidates its entire stream, never its sibling.
                    del pending[kind]
    except _NATIVE_ERRORS:
        # Late demux errors invalidate even the apparently good prefix.
        pending.clear()
        return decoded, False
    if not decoded:
        pending.clear()
    return decoded, bool(decoded)


def run_clip(
    store: ArtifactStore,
    review: Audit,
    clip: Clip,
    tasks: Mapping[Kind, Task],
    *,
    decoder: Decoder,
    decoder_spec: dict[str, object],
) -> Outcome:
    """Run missing tasks in lockstep. Commit streams only after successful EOF."""
    started = perf_counter_ns()
    if clip not in review.eligible:
        raise ValueError("Ineligible recording")
    registered = store.verify(clip.recording_id)
    if not check_authorized(registered, clip, review.inventory.purpose):
        raise ValueError("Missing extraction approval")
    source = {
        "recording_id": clip.recording_id,
        "sha256": registered.sha256,
        "size_bytes": registered.size_bytes,
        "signer_id": clip.signer_id,
        "session_id": clip.session_id,
        "label": clip.label,
        "permission_id": clip.permission_id,
        "origin": registered.origin,
        "purpose": review.inventory.purpose,
    }
    if not decoder_spec:
        raise ValueError("Missing decoder identity")
    specs = task_specs(tasks)
    states: dict[Kind, State] = dict.fromkeys(KINDS, "unrequested")
    calls: dict[Kind, int] = dict.fromkeys(KINDS, 0)
    cache: dict[Kind, Dataset] = {}
    valid: dict[Kind, Stream] = {}
    pending: dict[Kind, StreamBuilder] = {}
    requests: dict[Kind, dict[str, object]] = {}
    decoded_frames = 0
    decoded = True
    for kind, spec in specs.items():
        identity: dict[str, object] = {
            "format": "signlab-landmark-extraction/1",
            "schema": STREAM_SCHEMA,
            "source": source,
            "decoder": decoder_spec,
            "task": spec,
        }
        requests[kind] = identity
        entry = store.manifest(digest(identity))
        if entry is None:
            states[kind] = "failed"
            pending[kind] = StreamBuilder(kind)
        else:
            valid[kind] = _read_stream(store, entry, kind)
            cache[kind] = entry
            states[kind] = "cached"
    if pending:
        active = tuple(pending)
        try:
            decoded_frames, decoded = _track(
                store.read(clip.recording_id), decoder, pending, tasks, calls
            )
        finally:
            for kind in active:
                try:
                    tasks[kind].close()
                except _NATIVE_ERRORS:
                    pending.pop(kind, None)
        for kind, builder in pending.items():
            stream = builder.finish()
            # Validate alignment with a sibling cached on a previous pass before publishing.
            other = valid.get("pose" if kind == "hands" else "hands")
            if other and tuple(f.stamp for f in stream.frames) != tuple(
                f.stamp for f in other.frames
            ):
                continue
            entry = store.commit(requests[kind], [stream.to_bytes()])
            # A concurrent producer may have won the immutable commit.
            valid[kind] = _read_stream(store, entry, kind)
            cache[kind] = entry
            states[kind] = "extracted"

    counts = coverage(valid.get("hands"), valid.get("pose"))
    version = None
    if cache.keys() == tasks.keys():
        version = publish_index(
            store,
            {
                "format": "signlab-landmark-clip/1",
                "source": source,
                "review_id": review.inventory.review_id,
                "streams": {k: entry.version for k, entry in cache.items()},
            },
        )
    measurement = Measurement(
        decoded=decoded,
        elapsed_ms=(perf_counter_ns() - started) / 1_000_000,
        size_bytes=sum(entry.output.size_bytes for entry in cache.values()),
        coverage=counts,
        failed=version is None,
        cached=not decoded_frames and decoded,
        partial_cache=bool(decoded_frames) and "cached" in states.values(),
    )
    return Outcome(version, states, measurement, calls, decoded_frames)
