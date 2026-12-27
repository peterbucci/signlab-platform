"""Bounded local HTTP transport. Consumers never receive a PostgreSQL login."""

import hashlib
import os
import secrets
import stat
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any, Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel
from signlab_contracts.intake import IntakeClaim
from signlab_contracts.jobs import (
    Claim,
    Completion,
    Failure,
    Job,
    JobRequest,
    Progress,
    Receipt,
    Ticket,
    fingerprint,
)
from signlab_contracts.prepare import PrepareClaim
from signlab_storage import jobs


def authorize(variable: str) -> Callable[..., None]:
    def check(
        request: Request,
        response: Response,
        credentials: Annotated[
            HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))
        ],
    ) -> None:
        token = os.environ.get(variable)
        if (
            not token
            or not credentials
            or not secrets.compare_digest(credentials.credentials.encode(), token.encode())
        ):
            raise HTTPException(401, "unauthorized")
        if request.headers.get("origin"):
            raise HTTPException(403, "browser_access_disabled")
        response.headers["Cache-Control"] = "no-store"

    return check


router = APIRouter()
operator = APIRouter(prefix="/jobs", dependencies=[Depends(authorize("SIGNLAB_JOBS_TOKEN"))])
worker = APIRouter(prefix="/queue", dependencies=[Depends(authorize("SIGNLAB_TOKEN"))])


class Status(BaseModel):
    handler: Literal["synthetic", "raw", "video", "preview", "build", "fit", "score"] = "synthetic"
    job_id: UUID
    run_id: UUID | None
    stage: Literal["extraction", "preprocessing", "training", "evaluation", "export"]
    status: Literal["queued", "running", "succeeded", "failed", "cancelled"]
    attempts: int
    max_attempts: int
    event_seq: int
    lease_until: datetime | None
    output_id: str | None


def query(operation: Callable[..., dict[str, Any] | None], *args: object) -> dict[str, Any] | None:
    try:
        return operation(*args)
    except psycopg.errors.UniqueViolation:
        raise HTTPException(409, "identity_conflict") from None
    except psycopg.errors.CheckViolation:
        raise HTTPException(409, "transition_rejected") from None
    except (psycopg.Error, KeyError):
        raise HTTPException(503, "queue_unavailable") from None


def known(row: dict[str, Any] | None) -> Status:
    if not row:
        raise HTTPException(404, "unknown_job")
    return Status.model_validate(row)


@operator.post("", status_code=202)
def submit(
    request: Job,
    idempotency_key: Annotated[str, Header(pattern="^[A-Za-z0-9_-]{1,96}$")],
) -> Status:
    return known(query(jobs.submit, idempotency_key, request.model_dump(exclude_defaults=True)))


@operator.get("/{job_id}")
def status(job_id: UUID) -> Status:
    return known(query(jobs.call, "job_status", job_id))


@operator.post("/{job_id}/cancel")
def cancel(job_id: UUID) -> Status:
    return known(query(jobs.call, "job_cancel", job_id))


@worker.post("/claim", response_model=Claim | IntakeClaim | PrepareClaim, responses={204: {}})
def claim() -> Claim | IntakeClaim | PrepareClaim | Response:
    row = query(jobs.call, "job_claim")
    if row and row["request"]["format"] == "studio-prepare/1":
        return PrepareClaim.model_validate(row)
    if row and row["request"]["format"] == "studio-extract/1":
        return IntakeClaim.model_validate(row)
    return Claim.model_validate(row) if row else Response(status_code=204)


def exchange(job_id: UUID, proof: Ticket, action: str, *args: object) -> dict[str, Any]:
    row = query(jobs.exchange, job_id, proof.token, action, *args)
    if not row:
        raise HTTPException(409, "lease_lost")
    return row


@worker.post("/{job_id}/progress")
def progress(job_id: UUID, update: Progress) -> Status:
    row = query(jobs.call, "job_report", job_id, UUID(update.token), update.completed, update.total)
    if not row:
        raise HTTPException(409, "lease_lost")
    return known(row)


@worker.post("/{job_id}/heartbeat")
def heartbeat(job_id: UUID, ticket: Ticket) -> Status:
    return known(exchange(job_id, ticket, "heartbeat"))


@worker.post("/{job_id}/fail")
def fail(job_id: UUID, failure: Failure) -> Status:
    return known(exchange(job_id, failure, failure.reason))


def verify(job_id: UUID, digest: str, assignment: dict[str, Any]) -> int:
    """Read only the bounded synthetic receipt from a dedicated read-only volume."""
    try:
        path = Path(os.environ["SIGNLAB_RESULTS"]) / digest
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
        if path.is_symlink():
            raise ValueError
        with os.fdopen(os.open(path, flags), "rb") as source:
            if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
                raise ValueError
            raw = source.read(4097)
        if len(raw) > 4096 or hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError
        receipt = Receipt.model_validate_json(raw)
        request = JobRequest.model_validate(assignment["request"]).root
        if (
            receipt.job_id != str(job_id)
            or receipt.attempt_id != assignment["attempt_id"]
            or receipt.request_sha256 != fingerprint(request)
            or len(receipt.result.deltas) != len(request.manifest.samples) - 1
            or receipt.model_dump_json().encode() != raw
        ):
            raise ValueError
        return len(raw)
    except (OSError, ValueError, KeyError):
        raise HTTPException(422, "invalid_output") from None


@worker.post("/{job_id}/complete")
def complete(job_id: UUID, proof: Completion) -> Status:
    row = exchange(job_id, proof, "inspect", proof.sha256)
    if row.get("status") == "succeeded":
        return known(row)
    size = verify(job_id, proof.sha256, row)
    return known(exchange(job_id, proof, "succeeded", proof.sha256, size))


router.include_router(operator)
router.include_router(worker)
