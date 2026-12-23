"""Run #63 raw registration or #75 synchronized extraction under a #20 lease."""

import os
from collections.abc import Callable
from pathlib import Path

from signlab_contracts.intake import FailedClips, IntakeClaim, Offer, Published, SourceRef, Unit
from signlab_storage import LocalStore, StorageError
from signlab_storage.records import digest

from .extraction.audit import Clip, Inventory, audit
from .extraction.pipeline import Task, read_index, run_clip
from .extraction.runtime import MediaPipeTask, decode, decoder_identity
from .extraction.streams import Kind
from .intake import points


def register_raw(store: LocalStore, ref: SourceRef, n: int) -> Unit:
    source = store.verify(ref.id)
    if (
        source.sha256 != ref.sha256
        or source.kind != "landmarks"
        or "extraction" not in (source.permitted_uses or ())
    ):
        raise ValueError
    inputs: dict[str, object] = {
        "format": "raw-f32/1",
        "source": ref.id,
        "sha256": ref.sha256,
        "frames": ref.frames,
        "timestamps": None,
        "handedness": None,
        "anchors": None,
    }
    entry = store.manifest(digest(inputs))
    cached = entry is not None
    if entry is None:
        data, count = points(store.read(ref.id))
        if ref.frames != count:
            raise ValueError
        entry = store.commit(inputs, [data])
    out = store.verify(entry.output.id)
    if not ref.frames:
        raise ValueError
    return Unit(
        ordinal=n,
        source=ref.id,
        stream="hands",
        version=entry.version,
        task=None,
        sha256=out.sha256,
        size=out.size_bytes,
        frames=ref.frames,
        detected=ref.frames,
        missing_shoulders=None,
        cached=cached,
    )


def video(
    store: LocalStore, offer: Offer, ref: SourceRef, n: int, kinds: list[Kind], base: Path
) -> list[Unit]:
    clip = Clip(
        recording_id=ref.id,
        label=ref.label,
        permission_id=offer.permission,
        authorized=True,
        signer_id=ref.signer,
        session_id=ref.session,
    )
    review = audit(
        store,
        Inventory(
            format="signlab-extraction-inventory/1",
            purpose="synthetic" if offer.origin == "synthetic" else "development",
            review_id=offer.permission,
            clips=(clip,),
        ),
    )
    tasks: dict[Kind, Task] = {}
    for kind in kinds:
        file = "hand_landmarker.task" if kind == "hands" else "pose_landmarker_lite.task"
        tasks[kind] = MediaPipeTask(kind, (base / file).read_bytes())
    result = run_clip(store, review, clip, tasks, decoder=decode, decoder_spec=decoder_identity())
    if not result.version:
        raise ValueError("incomplete")
    streams = read_index(store, result.version, "signlab-landmark-clip/1")["streams"]
    if not isinstance(streams, dict):
        raise TypeError
    stats = result.measurement.coverage
    units = []
    for kind in kinds:
        version = streams[kind]
        out = store.verify("processed-" + version)
        detected = (
            stats["hand_0"] + stats["hand_1"] - stats["both_hands"]
            if kind == "hands"
            else stats["pose"]
        )
        units.append(
            Unit(
                ordinal=n,
                source=ref.id,
                stream=kind,
                version=version,
                task=str(tasks[kind].identity()["task_sha256"]),
                sha256=out.sha256,
                size=out.size_bytes,
                frames=stats["frames"],
                detected=detected,
                missing_shoulders=stats["frames"] - stats["shoulders"] if kind == "pose" else None,
                cached=result.states[kind] == "cached",
            )
        )
    return units


def extract(job: IntakeClaim, report: Callable[[int, int], None]) -> bytes | FailedClips:
    base = Path(os.environ["SIGNLAB_RESULTS"])
    store = LocalStore(base / "managed")
    request = job.request
    offer = Offer.model_validate(store.read_link(request.manifest_id))
    if (
        request.handler != offer.route
        or request.total != len(offer.clips)
        or (offer.route == "raw" and request.streams != ["hands"])
    ):
        raise ValueError("incompatible")
    failed: list[int] = []
    units: list[Unit] = []
    for n, ref in enumerate(offer.clips):
        try:
            if offer.route == "raw":
                units.append(register_raw(store, ref, n))
            else:
                units.extend(video(store, offer, ref, n, request.streams, base))
        except (OSError, StorageError, ValueError, RuntimeError, ImportError):
            failed.append(n)
        # Lease denial stops the batch. No publication until all units verify.
        report(n + 1, len(offer.clips))
    if failed:
        return FailedClips(token=job.token, ordinals=failed)
    return (
        Published(
            format="studio-streams/1",
            job_id=job.job_id,
            attempt_id=job.attempt_id,
            request=request,
            units=units,
        )
        .model_dump_json()
        .encode()
    )
