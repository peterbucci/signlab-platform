"""Paired Studio catalog and operator-scoped worker publication for #23."""

import hashlib
import os
from pathlib import Path
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field
from signlab_contracts.intake import FailedClips, Label, Name, Offer, Published, Stream, Unit
from signlab_contracts.jobs import Completion, Digest
from signlab_storage import LocalStore, StorageError, jobs
from signlab_storage.files import source_path

from .jobs import Status, authorize, exchange, known, query
from .monitor import session

router = APIRouter()
browser = APIRouter(prefix="/monitor", dependencies=[Depends(session)])
worker = APIRouter(prefix="/queue", dependencies=[Depends(authorize("SIGNLAB_TOKEN"))])


class Pin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    digest: Digest


class Save(BaseModel):
    model_config = ConfigDict(extra="forbid")
    experiment_id: UUID
    previous: UUID | None = None
    name: Name
    version_id: UUID | None = None
    streams: list[Stream] = Field(max_length=2)
    reuse_job: UUID | None = None
    copied_from: UUID | None = None


class Rename(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Name
    previous_name: str = Field(max_length=56)


class Registered(BaseModel):
    id: UUID


class Saved(Registered):
    revision_id: UUID


class RegisteredStream(Unit):
    extraction_id: str
    artifact_id: str


class Batch(BaseModel):
    job: UUID
    receipt: Digest
    streams: list[Stream]
    units: list[RegisteredStream]


class SourceView(Pin):
    id: UUID | None
    dataset_id: UUID | None
    dataset: str
    route: Literal["raw", "video"]
    origin: Literal["synthetic", "participant", "licensed"]
    permission: Digest
    use: Literal["extraction"]
    eligible: int
    unmatched: int
    missing_files: int
    excluded: int
    duplicates: int
    grouped: int
    train: int
    validation: int
    classes: dict[str, int]
    clip_labels: list[Label]
    features: list[UUID]
    batches: list[Batch]


class Work(BaseModel):
    id: UUID
    status: Literal["queued", "running", "failed", "cancelled", "succeeded"]
    failed: list[int] | None


class Experiment(BaseModel):
    experiment_id: UUID
    id: UUID
    revision: int
    draft: bool
    name: str
    version_id: UUID | None
    copied_from: UUID | None
    streams: list[Stream]
    reuse_job: UUID | None
    job: Work | None
    preparing: str | None = None
    configured: bool = False
    trained: bool = False
    evaluated: bool = False
    scoring: str | None = None


def private() -> LocalStore:
    return LocalStore(Path(os.environ["SIGNLAB_RESULTS"]) / "managed")


def manifest(pin: str) -> Offer:
    try:
        return Offer.model_validate(private().read_link(pin))
    except (StorageError, ValueError):
        raise HTTPException(409, "unavailable_source") from None


@worker.post("/offer")
def offer(pin: Pin) -> Pin:
    body = manifest(pin.digest)
    query(jobs.call, "studio_register", pin.digest, Jsonb(body.model_dump()))
    return pin


@browser.post("/datasets")
def register(pin: Pin) -> Registered:
    manifest(pin.digest)
    row = query(jobs.call, "studio_register", pin.digest, None)
    if not row:
        raise HTTPException(404, "unknown_offer")
    return Registered.model_validate(row)


def sources() -> list[dict[str, Any]]:
    return list((query(jobs.call, "studio_sources") or {})["items"])


@browser.get("/datasets")
def browse() -> list[SourceView]:
    from collections import Counter

    results = []
    for row in sources():
        info = Offer.model_validate(row.pop("info"))
        results.append(
            SourceView(
                **row,
                **info.model_dump(exclude={"clips", "format", "development"}),
                train=info.development.partitions.count("train") if info.development else 0,
                validation=info.development.partitions.count("validation")
                if info.development
                else 0,
                eligible=len(info.clips),
                grouped=sum(1 for c in info.clips if c.signer and c.session),
                classes=dict(Counter(c.label for c in info.clips)),
                clip_labels=[c.label for c in info.clips] if row["batches"] else [],
            )
        )
    return results


@browser.get("/experiments")
def experiments() -> list[Experiment]:
    rows = query(jobs.call, "studio_experiments")
    return [Experiment.model_validate(item) for item in (rows or {})["items"]]


@browser.get("/experiment-revisions")
def revisions() -> list[Experiment]:
    rows = query(jobs.call, "studio_revisions")
    return [Experiment.model_validate(item) for item in (rows or {})["items"]]


@browser.post("/experiments/{experiment_id}/rename")
def rename(experiment_id: UUID, body: Rename) -> Registered:
    return Registered.model_validate(
        query(jobs.call, "studio_rename", experiment_id, body.name, body.previous_name)
    )


@browser.post("/experiments")
def save(body: Save) -> Saved:
    if body.reuse_job:
        batch = next(
            (
                b
                for source in sources()
                if source["id"] == str(body.version_id)
                for b in source["batches"]
                if b["job"] == str(body.reuse_job) and set(body.streams) <= set(b["streams"])
            ),
            None,
        )
        if not batch:
            raise HTTPException(409, "incompatible_stream")
        check_receipt(batch["receipt"], body.reuse_job)
    return Saved.model_validate(
        query(
            jobs.call,
            "studio_save",
            body.experiment_id,
            body.previous,
            body.name,
            body.version_id,
            body.streams,
            body.reuse_job,
            body.copied_from,
        )
    )


@browser.post("/experiments/{revision}/extract", status_code=202)
def submit(revision: UUID, idempotency_key: Annotated[UUID, Header()]) -> Status:
    return known(query(jobs.call, "studio_submit", revision, "intake-" + str(idempotency_key)))


def check_receipt(
    pin: str, job_id: UUID, proof: dict[str, Any] | None = None
) -> tuple[Published, int]:
    """Re-hash each committed #63 output through the read-only result mount."""
    try:
        file = source_path(Path(os.environ["SIGNLAB_RESULTS"]), pin)
        with file.open("rb") as src:
            raw = src.read(131073)
        if len(raw) > 131072 or hashlib.sha256(raw).hexdigest() != pin:
            raise ValueError
        receipt = Published.model_validate_json(raw)
        req = receipt.request
        if str(job_id) != receipt.job_id or (
            proof
            and (proof["attempt_id"] != receipt.attempt_id or proof["request"] != req.model_dump())
        ):
            raise ValueError
        store = private()
        inventory = manifest(req.manifest_id)
        expected = {(i, k) for i in range(len(inventory.clips)) for k in req.streams}
        if req.total != len(inventory.clips) or req.handler != inventory.route:
            raise ValueError
        for unit in receipt.units:
            expected.remove((unit.ordinal, unit.stream))
            clip = inventory.clips[unit.ordinal]
            entry = store.manifest(unit.version)
            if (
                not entry
                or entry.output.id != "processed-" + unit.version
                or unit.source != clip.id
            ):
                raise ValueError
            out = store.verify(entry.output.id)
            if (
                unit.sha256 != out.sha256
                or unit.size != out.size_bytes
                or unit.detected > unit.frames
            ):
                raise ValueError
            spec = entry.inputs
            if req.handler == "raw":
                if (
                    spec
                    != {
                        "format": "raw-f32/1",
                        "source": clip.id,
                        "sha256": clip.sha256,
                        "frames": clip.frames,
                        "timestamps": None,
                        "handedness": None,
                        "anchors": None,
                    }
                    or unit.task
                    or unit.frames != clip.frames
                    or unit.stream != "hands"
                ):
                    raise ValueError
            else:
                task = spec["task"]
                source = spec["source"]
                if (
                    spec["format"] != "signlab-landmark-extraction/1"
                    or not isinstance(task, dict)
                    or not isinstance(source, dict)
                    or source["recording_id"] != clip.id
                    or source["sha256"] != clip.sha256
                    or source["permission_id"] != inventory.permission
                    or source["label"] != clip.label
                    or source["signer_id"] != clip.signer
                    or source["session_id"] != clip.session
                    or task["kind"] != unit.stream
                    or not unit.task
                    or task["task_sha256"] != unit.task
                ):
                    raise ValueError
        if expected:
            raise ValueError
        return receipt, len(raw)
    except (StorageError, OSError, ValueError, KeyError, TypeError, IndexError):
        raise HTTPException(422, "invalid_stream_batch") from None


@worker.post("/{job_id}/publish")
def publish(job_id: UUID, ticket: Completion) -> Status:
    proof = exchange(job_id, ticket, "inspect", ticket.sha256)
    if proof.get("status") == "succeeded":
        return known(proof)
    receipt, size = check_receipt(ticket.sha256, job_id, proof)
    row = query(
        jobs.call,
        "studio_finish",
        job_id,
        UUID(ticket.token),
        ticket.sha256,
        size,
        Jsonb(receipt.model_dump()),
        None,
    )
    if not row:
        raise HTTPException(409, "lease_lost")
    return known(row)


@worker.post("/{job_id}/failed-clips")
def failed(job_id: UUID, failure: FailedClips) -> Status:
    row = query(
        jobs.call, "studio_finish", job_id, UUID(failure.token), None, None, None, failure.ordinals
    )
    if not row:
        raise HTTPException(409, "lease_lost")
    return known(row)


router.include_router(browser)
router.include_router(worker)
