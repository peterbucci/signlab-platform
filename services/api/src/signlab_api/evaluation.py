"""Freeze a generated independent protocol before dispatch. Never load a graph in FastAPI."""

import os
from pathlib import Path
from typing import Annotated
from uuid import UUID
from zipfile import BadZipFile

from fastapi import APIRouter, Depends, Header, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel
from signlab_contracts.evaluation import (
    COHORTS,
    Protocol,
    Report,
    ScoreInput,
    ScoreRequest,
    Selection,
    policy,
    separate,
)
from signlab_contracts.intake import Offer
from signlab_contracts.jobs import Completion, Ticket
from signlab_contracts.training import MAX_MANIFEST, Trained
from signlab_storage import StorageError, jobs
from signlab_storage.records import digest

from .jobs import Status, authorize, exchange, known, query
from .monitor import RecentJob, session
from .training import verified_bytes, verify_checkpoint

router = APIRouter()
browser = APIRouter(prefix="/monitor/experiments", dependencies=[Depends(session)])
worker = APIRouter(prefix="/queue", dependencies=[Depends(authorize("SIGNLAB_TOKEN"))])


class Entry(BaseModel):
    job: RecentJob
    experiment: str
    version_id: UUID
    selection: ScoreRequest
    seed: int
    architecture: str
    evaluation_id: UUID | None
    report: Report | None


class History(BaseModel):
    protocols: list[Protocol]
    entries: list[Entry]


@browser.get("/{rev}/evaluate")
def history(rev: UUID) -> History:
    row = query(jobs.call, "score_history", rev)
    if row is None:
        raise HTTPException(404, "unknown_revision")
    return History(protocols=[policy(key) for key in COHORTS], entries=row["entries"])


def resolve(rev: UUID, selection: Selection) -> tuple[ScoreRequest, ScoreInput]:
    row = query(jobs.call, "score_source", rev, UUID(selection.model_id))
    if not row:
        raise HTTPException(409, "checkpoint_unavailable")
    try:
        source = Offer.model_validate(row["offer"])
        separate(selection.cohort, source)
        task = ScoreInput(fit=row["fit"], trained=row["trained"])
        doc = task.trained
        bundle = row["bundle"]
        root = Path(os.environ["SIGNLAB_RESULTS"])
        if (
            digest(source.model_dump()) != task.fit.source
            or selection.checkpoint != doc.checkpoint
            or Trained.model_validate_json(verified_bytes(root, bundle, MAX_MANIFEST)) != doc
        ):
            raise ValueError
        verify_checkpoint(root, doc, task.fit)
        req = ScoreRequest(
            **selection.model_dump(include=set(Selection.model_fields)),
            format="studio-evaluate/1",
            handler="score",
            stage="evaluation",
            total=20,
            revision=str(rev),
            checkpoint_id=row["checkpoint_id"],
            bundle=bundle,
            run=doc.request.run_id,
            split=doc.split,
            configuration=doc.request.configuration_sha256,
        )
        return req, task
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
        raise HTTPException(409, "incompatible_or_unavailable") from None


@browser.post("/{rev}/evaluate", status_code=202)
def submit(rev: UUID, body: Selection, idempotency_key: Annotated[UUID, Header()]) -> Status:
    req, _ = resolve(rev, body)
    return known(query(jobs.call, "score_submit", rev, idempotency_key, Jsonb(req.model_dump())))


def inspect_request(request: ScoreRequest) -> ScoreInput:
    frozen, task = resolve(UUID(request.revision), request)
    if frozen != request:
        raise HTTPException(409, "selection_changed")
    return task


@worker.post("/{job_id}/score-input")
def recipe(job_id: UUID, ticket: Ticket) -> ScoreInput:
    lease = exchange(job_id, ticket, "inspect")
    if lease["request"]["handler"] != "score":
        raise HTTPException(409, "wrong_job")
    return inspect_request(ScoreRequest.model_validate(lease["request"]))


@worker.post("/{job_id}/scored")
def publish(job_id: UUID, proof: Completion) -> Status:
    lease = exchange(job_id, proof, "inspect", proof.sha256)
    if lease.get("status") == "succeeded":
        return known(lease)
    try:
        raw = verified_bytes(Path(os.environ["SIGNLAB_RESULTS"]), proof.sha256, MAX_MANIFEST)
        doc = Report.model_validate_json(raw)
        if (
            doc.job_id != str(job_id)
            or doc.attempt_id != lease["attempt_id"]
            or doc.request.model_dump() != lease["request"]
        ):
            raise ValueError
    except (ValueError, KeyError, OSError, StorageError):
        raise HTTPException(422, "invalid_report") from None
    inspect_request(doc.request)
    return known(
        query(
            jobs.call,
            "score_finish",
            job_id,
            UUID(proof.token),
            proof.sha256,
            len(raw),
            Jsonb(doc.model_dump()),
        )
    )


router.include_router(browser)
router.include_router(worker)
