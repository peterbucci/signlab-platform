"""Track a licensed PopSign archive member without creating a recording on disk."""

import hashlib
from collections.abc import Mapping
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from signlab_storage import LocalStore, StorageError
from signlab_storage.records import digest

from .audit import Sign
from .pipeline import (
    _NATIVE_ERRORS,
    KINDS,
    Decoder,
    Task,
    _read_stream,
    _track,
    publish_index,
    read_index,
    task_specs,
)
from .streams import STREAM_SCHEMA, Kind, Stream, StreamBuilder
from .views import _frames

_CLIP = "signlab-popsign-clip/1"
_STREAM = "signlab-popsign-stream/1"
_Hash = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


class _Source(BaseModel):
    """Only persist opaque identities and the original split. Sessions are unknown."""

    model_config = ConfigDict(strict=True, extra="forbid", hide_input_in_errors=True)
    recording_id: _Hash
    sha256: _Hash
    archive_sha256: _Hash
    size_bytes: Annotated[int, Field(gt=0)]
    signer_id: Annotated[
        str, Field(pattern=r"^(?:participant_[a-f0-9]{32}|(?:participant-)?[a-f0-9]{64})$")
    ]
    session_id: None
    label: Sign
    split: Literal["train", "val", "test"]
    permission_id: Literal["popsign-cc-by-4"]
    purpose: Literal["extraction-only"]
    origin: Literal["licensed"]


def track(
    store: LocalStore,
    source: dict[str, object],
    raw: bytes,
    tasks: Mapping[Kind, Task],
    *,
    decoder: Decoder,
    decoder_spec: dict[str, object],
) -> str:
    """Verify before cache lookup. Only publish a pair after both streams round-trip."""
    checked = _Source.model_validate(source)
    if checked.size_bytes != len(raw) or checked.sha256 != hashlib.sha256(raw).hexdigest():
        raise ValueError("PopSign clip does not match the archive inventory")
    if tasks.keys() != set(KINDS) or not decoder_spec:
        raise ValueError("PopSign requires both tasks and a decoder identity")
    source = checked.model_dump()
    requests: dict[Kind, dict[str, object]] = {
        kind: {
            "format": _STREAM,
            "schema": STREAM_SCHEMA,
            "source": source,
            "decoder": decoder_spec,
            "task": spec,
        }
        for kind, spec in task_specs(tasks).items()
    }
    versions = {kind: digest(request) for kind, request in requests.items()}
    valid: dict[Kind, Stream] = {}
    pending: dict[Kind, StreamBuilder] = {}
    for kind, version in versions.items():
        entry = store.manifest(version)
        if entry is None:
            pending[kind] = StreamBuilder(kind)
        else:
            valid[kind] = _read_stream(store, entry, kind)

    if pending:
        active = tuple(pending)
        try:
            _, decoded = _track(raw, decoder, pending, tasks, dict.fromkeys(KINDS, 0))
        finally:
            for kind in active:
                try:
                    tasks[kind].close()
                except _NATIVE_ERRORS:
                    pending.pop(kind, None)
        if not decoded:
            raise ValueError("Incomplete PopSign video")
        for kind, builder in pending.items():
            stream = builder.finish()
            # A retry with incompatible timestamps must not poison the missing stream key.
            if valid:
                _frames(valid.get("hands", stream), valid.get("pose", stream))
            entry = store.commit(requests[kind], [stream.to_bytes()])
            valid[kind] = _read_stream(store, entry, kind)

    if valid.keys() != set(KINDS):
        raise ValueError("Incomplete PopSign landmark pair")
    _frames(valid["hands"], valid["pose"])
    return publish_index(store, {"format": _CLIP, "source": source, "streams": versions})


def reopen(
    store: LocalStore,
    version: str,
    *,
    archive: dict[str, object] | None = None,
    sizes: dict[Kind, int] | None = None,
) -> tuple[dict[str, object], dict[Kind, Stream]]:
    """Verify retained stream bytes and their source links after the archive is gone."""
    index = read_index(store, version, _CLIP)
    try:
        source = _Source.model_validate(index.get("source")).model_dump()
    except ValidationError as error:
        raise StorageError("invalid_source") from error
    refs = index.get("streams")
    if not isinstance(refs, dict) or refs.keys() != set(KINDS):
        raise StorageError("incompatible_stream")
    streams: dict[Kind, Stream] = {}
    decoder = None
    for kind in KINDS:
        entry = store.manifest(refs[kind])
        if entry is None:
            raise StorageError("missing")
        task = entry.inputs.get("task")
        if (
            entry.inputs.get("format") != _STREAM
            or entry.inputs.get("source") != source
            or not isinstance(task, dict)
            or task.get("kind") != kind
            or not entry.inputs.get("decoder")
            or (decoder is not None and entry.inputs["decoder"] != decoder)
        ):
            raise StorageError("invalid_source")
        decoder = entry.inputs["decoder"]
        if archive is not None:
            specs = archive.get("tasks")
            if (
                not isinstance(specs, dict)
                or specs.get(kind) != task
                or decoder != archive.get("decoder")
            ):
                raise StorageError("invalid_metadata")
        streams[kind] = _read_stream(store, entry, kind)
        if sizes is not None:
            sizes[kind] = entry.output.size_bytes
    _frames(streams["hands"], streams["pose"])
    return source, streams
