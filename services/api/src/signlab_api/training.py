"""Authorized Studio schedules, lease-fenced epoch reporting and private model publication."""

import hashlib
import json
import os
from datetime import datetime
from io import BytesIO
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID
from zipfile import ZIP_STORED, BadZipFile, ZipFile

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field
from signlab_contracts.evaluation import ScoreClaim
from signlab_contracts.jobs import Completion, Digest, Identifier, Ticket, Wire
from signlab_contracts.model_stage import Configuration, Seed
from signlab_contracts.training import (
    MAX_CHECKPOINT,
    MAX_MANIFEST,
    Certificate,
    Epoch,
    FitClaim,
    FitInput,
    Trained,
    Update,
)
from signlab_storage import StorageError, jobs
from signlab_storage.files import source_path
from signlab_storage.records import digest

from .jobs import Status, authorize, exchange, known, query
from .model_stage import workspace
from .monitor import RecentJob, session

router = APIRouter()
browser = APIRouter(prefix="/monitor/experiments", dependencies=[Depends(session)])
worker = APIRouter(prefix="/queue", dependencies=[Depends(authorize("SIGNLAB_TOKEN"))])


class Selection(Wire):
    ordinal: int = Field(ge=1)
    configuration_id: Identifier
    sha256: Digest
    build: Identifier
    seed: Seed | None = None


class Submitted(BaseModel):
    schedule: UUID


class Attempt(BaseModel):
    id: UUID
    ordinal: int
    outcome: (
        Literal["expired", "cancelled", "transient", "invalid_output", "handler_error", "succeeded"]
        | None
    )
    started: datetime
    ended: datetime | None
    epochs: list[Epoch]


class Dataset(BaseModel):
    name: str
    source: Digest
    origin: Literal["synthetic", "licensed", "participant"]


class Run(BaseModel):
    job: RecentJob
    schedule: UUID
    seed: Seed
    architecture: str
    ordinal: int
    build: UUID
    configuration_id: UUID
    processed_id: UUID
    split: Digest
    plan: Digest
    source: Digest
    streams: Digest
    stream_ids: list[UUID]
    configuration_sha256: Digest
    origin: str
    total: int
    attempts: list[Attempt]
    model_id: UUID | None
    checkpoint_id: UUID | None
    result: Certificate | None


class History(BaseModel):
    dataset: Dataset | None
    runs: list[Run]


@browser.get("/{rev}/train")
def history(rev: UUID) -> History:
    return History.model_validate(query(jobs.call, "fit_history", rev))


@browser.post("/{rev}/train", status_code=202)
def submit(rev: UUID, body: Selection, idempotency_key: Annotated[UUID, Header()]) -> Submitted:
    data = workspace(rev)
    selected = next((v for v in data.history if v.ordinal == body.ordinal), None)
    if (
        not selected
        or not data.binding
        or str(data.job) != body.build
        or str(selected.id) != body.configuration_id
        or str(selected.processed_id) != data.binding.processed_id
        or body.sha256 != selected.sha256
        or (body.seed is not None and body.seed not in selected.options.training.seeds)
    ):
        raise HTTPException(409, "review_input_and_configuration")
    config = Configuration(
        format="studio-model/1",
        binding=data.binding,
        architecture=selected.options.architecture,
        training=selected.options.training,
    )
    if digest(config.model_dump()) != selected.sha256:
        raise HTTPException(409, "binding_changed")
    return Submitted.model_validate(
        query(jobs.call, "fit_submit", rev, idempotency_key, Jsonb(body.model_dump()))
    )


@worker.post("/claim-fit", response_model=FitClaim | ScoreClaim, responses={204: {}})
def claim() -> FitClaim | ScoreClaim | Response:
    row = query(jobs.call, "fit_claim")
    if row and row["request"]["handler"] == "score":
        return ScoreClaim.model_validate(row)
    return FitClaim.model_validate(row) if row else Response(status_code=204)


@worker.post("/{job_id}/fit-input")
def recipe(job_id: UUID, ticket: Ticket) -> FitInput:
    row = query(jobs.call, "fit_input", job_id, UUID(ticket.token))
    if not row:
        raise HTTPException(409, "lease_lost")
    return FitInput.model_validate(row)


@worker.post("/{job_id}/epoch")
def report(job_id: UUID, update: Update) -> Status:
    return known(
        query(
            jobs.call, "fit_record", job_id, UUID(update.token), Jsonb(update.metrics.model_dump())
        )
    )


def verified_bytes(root: Path, key: str, limit: int) -> bytes:
    with source_path(root, key).open("rb") as src:
        data = src.read(limit + 1)
    if not data or len(data) > limit or hashlib.sha256(data).hexdigest() != key:
        raise ValueError("Invalid artifact")
    return data


def verify_checkpoint(root: Path, doc: Trained, task: FitInput) -> None:
    """Verify worker reload evidence and inspect the archive without deserializing a graph."""
    config = task.configuration
    b = config.binding
    req = doc.request
    if (
        req.configuration_sha256 != digest(config.model_dump())
        or doc.source != task.source
        or doc.build != task.build
        or req.processed_id != b.processed_id
        or doc.output_sha256 != b.output_sha256
        or doc.split != b.split
        or doc.order != b.order
        or not doc.weights_changed
        or req.seed not in config.training.seeds
        or req.total != config.training.epochs
        or len(doc.epochs) > req.total
    ):
        raise ValueError("Invalid lineage")
    best = doc.epochs[0]
    for n, epoch in enumerate(doc.epochs, 1):
        if n - best.epoch > config.training.patience:
            raise ValueError("Late epoch")
        if epoch.val_accuracy > best.val_accuracy:
            best = epoch
        if epoch.epoch != n or epoch.best != best.epoch:
            raise ValueError("Incorrect checkpoint selection")
    if len(doc.epochs) != req.total and len(doc.epochs) - best.epoch != config.training.patience:
        raise ValueError("Incomplete run")
    data = verified_bytes(root, doc.checkpoint, MAX_CHECKPOINT)
    with ZipFile(BytesIO(data)) as z:
        if (
            len(data) != doc.size
            or sorted(z.namelist()) != ["config.json", "metadata.json", "model.weights.h5"]
            or any(
                i.compress_type != ZIP_STORED or i.file_size > MAX_CHECKPOINT for i in z.infolist()
            )
            or z.getinfo("config.json").file_size > 1048576
            or hashlib.sha256(z.read("model.weights.h5")).hexdigest() != doc.weights
        ):
            raise ValueError("Invalid checkpoint")
        graph = json.loads(z.read("config.json"))["config"]
        expected = config.architecture.id.replace("-", "_")
        if expected in ("dense_459_v1", "lstm_417_v1", "tcn_439_v1"):
            expected = expected[:-3]
        layers = graph["layers"]
        if (
            graph["name"] != expected
            or layers[0]["config"]["batch_shape"] != [None, 30, 126]
            or layers[-1]["config"]["units"] != len(b.label_order)
        ):
            raise ValueError("Wrong graph")


@worker.post("/{job_id}/trained")
def publish(job_id: UUID, proof: Completion) -> Status:
    lease = exchange(job_id, proof, "inspect", proof.sha256)
    if lease.get("status") == "succeeded":
        return known(lease)
    task = recipe(job_id, proof)
    try:
        root = Path(os.environ["SIGNLAB_RESULTS"])
        raw = verified_bytes(root, proof.sha256, MAX_MANIFEST)
        doc = Trained.model_validate_json(raw)
        if (
            doc.job_id != str(job_id)
            or doc.attempt_id != lease["attempt_id"]
            or doc.request.model_dump() != lease["request"]
        ):
            raise ValueError
        verify_checkpoint(root, doc, task)
    except (
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        OSError,
        StorageError,
        BadZipFile,
        RuntimeError,
    ):
        raise HTTPException(422, "invalid_checkpoint") from None
    return known(
        query(
            jobs.call,
            "fit_finish",
            job_id,
            UUID(proof.token),
            proof.sha256,
            len(raw),
            Jsonb(doc.model_dump()),
        )
    )


router.include_router(browser)
router.include_router(worker)
