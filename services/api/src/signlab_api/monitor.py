"""Same-origin Studio monitoring and bearer-authenticated operator replay."""

import asyncio
import hmac
import os
import time
from collections.abc import AsyncIterator
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from signlab_contracts.jobs import JobEvent, JobRequest
from signlab_storage import jobs
from starlette.concurrency import run_in_threadpool

from signlab_api.jobs import Status, authorize, cancel, query, submit

COOKIE = "signlab_monitor"
CURSOR_MAX = 2**53 - 1
SESSION_SECONDS = 12 * 3600
router = APIRouter()


def signed(purpose: str, value: str) -> str:
    secret = os.environ["SIGNLAB_JOBS_TOKEN"].encode()
    return hmac.digest(secret, f"{purpose}/{value}".encode(), "sha256").hex()


def valid(purpose: str, credential: str, lifetime: int) -> bool:
    value, _, proof = credential.partition(".")
    if not value.isascii() or not value.isdecimal() or len(value) != 10:
        return False
    return 0 <= int(value) - time.time() <= lifetime and hmac.compare_digest(
        proof.encode(), signed(purpose, value).encode()
    )


def same_origin(request: Request, response: Response) -> None:
    if request.headers.get("sec-fetch-site") != "same-origin":
        raise HTTPException(403, "same_origin_required")
    if request.method != "GET" and (
        not request.headers.get("origin")
        or request.headers["origin"] != request.headers.get("x-studio-origin")
    ):
        raise HTTPException(403, "same_origin_required")
    response.headers["Cache-Control"] = "no-store"


def session(request: Request, response: Response) -> None:
    same_origin(request, response)
    if not valid("session", request.cookies.get(COOKIE, ""), SESSION_SECONDS):
        raise HTTPException(401, "pair_studio")


class Pair(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(max_length=80)


@router.post("/monitor/session", dependencies=[Depends(same_origin)])
def pair(body: Pair, response: Response) -> dict[str, bool]:
    if not valid("pair", body.code, 300):
        raise HTTPException(401, "invalid_code")
    end = str(int(time.time()) + SESSION_SECONDS)
    response.set_cookie(
        COOKIE,
        f"{end}.{signed('session', end)}",
        max_age=SESSION_SECONDS,
        httponly=True,
        samesite="strict",
        path="/monitor/",
    )
    return {"paired": True}


class RecentJob(Status):
    created_at: datetime


class Recent(BaseModel):
    items: list[RecentJob] = Field(max_length=12)


class Snapshot(RecentJob):
    experiment_id: UUID
    revision_id: UUID
    seed: int | None
    lease_expired: bool


class Batch(BaseModel):
    format: Literal["signlab-events/1"]
    job: Snapshot
    reset: bool
    trimmed_through: int
    events: list[JobEvent] = Field(max_length=23)


browser = APIRouter(prefix="/monitor", dependencies=[Depends(session)])


@browser.get("/jobs")
def recent() -> Recent:
    return Recent.model_validate(query(jobs.call, "job_recent"))


@browser.post("/check", status_code=202)
def check(idempotency_key: Annotated[UUID, Header()]) -> Status:
    # Only this fixed, bounded workload can be started through the monitor.
    task = JobRequest.model_validate(
        {
            "format": "signlab-job/1",
            "handler": "synthetic",
            "stage": "preprocessing",
            "threads": 1,
            "max_attempts": 2,
            "pace_ms": 500,
            "manifest": {"format": "signlab-synthetic/1", "samples": list(range(61))},
            "extraction_id": "fixture:points:1",
            "plan": "fixture:deltas:1",
            "split_id": "fixture:split:1",
        }
    ).root
    return submit(task, "monitor-" + str(idempotency_key))


@browser.post("/jobs/{job_id}/cancel")
def stop(job_id: UUID) -> Status:
    return cancel(job_id)


def read_batch(job_id: UUID, cursor: int | None) -> Batch:
    row = query(jobs.call, "job_feed", job_id, cursor)
    if not row:
        raise HTTPException(404, "unknown_job")
    return Batch.model_validate(row)


@router.get(
    "/jobs/{job_id}/events",
    dependencies=[Depends(authorize("SIGNLAB_JOBS_TOKEN"))],
    response_model=Batch,
)
@browser.get(
    "/jobs/{job_id}/events",
    response_model=Batch,
    responses={200: {"content": {"text/event-stream": {}}}},
)
async def events(
    job_id: UUID,
    after: Annotated[int | None, Query(ge=0, le=CURSOR_MAX)] = None,
    last_event_id: Annotated[str | None, Header(pattern="^[0-9]{1,16}$")] = None,
    stream: bool = False,
) -> Batch | Response:
    cursor = int(last_event_id) if last_event_id is not None else after
    if cursor is not None and cursor > CURSOR_MAX:
        raise HTTPException(422, "invalid_cursor")
    first = await run_in_threadpool(read_batch, job_id, cursor)
    if not stream:
        return first

    async def batches() -> AsyncIterator[str]:
        batch = first
        # Release the DB connection between reads. Reauthorize each bounded stream.
        for tick in range(120):
            if tick == 0 or batch.events or batch.reset or tick % 8 == 0:
                yield f"id: {batch.job.event_seq}\ndata: {batch.model_dump_json()}\n\n"
            if batch.job.status in ("succeeded", "failed", "cancelled"):
                break
            await asyncio.sleep(0.5)
            try:
                batch = await run_in_threadpool(read_batch, job_id, batch.job.event_seq)
            except HTTPException:
                break

    return StreamingResponse(
        batches(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"},
    )


router.include_router(browser)
