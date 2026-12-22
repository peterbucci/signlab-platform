"""Single-process development API. No artifact, training or durable queue access."""

import os
import secrets
from collections.abc import Callable
from typing import Annotated, Literal
from uuid import uuid4

import psycopg
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel
from signlab_contracts.synthetic import Assignment, SyntheticInput, SyntheticOutput
from starlette.middleware.trustedhost import TrustedHostMiddleware


class Run(BaseModel):
    run_id: str
    status: Literal["queued", "running", "succeeded"]
    result: SyntheticOutput | None = None


def probe_database() -> bool:
    # Standard libpq environment. Keep connection and query failures out of responses.
    try:
        with psycopg.connect(connect_timeout=2, options="-c statement_timeout=2000") as db:
            return db.execute("SELECT 1").fetchone() == (1,)
    except psycopg.Error:
        return False


def authorize(
    request: Request,
    credentials: Annotated[
        HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))
    ],
) -> None:
    token = os.environ.get("SIGNLAB_TOKEN")
    if (
        not token
        or not credentials
        or not secrets.compare_digest(credentials.credentials.encode(), token.encode())
    ):
        raise HTTPException(401, "unauthorized")
    if request.headers.get("origin"):
        raise HTTPException(403, "browser_access_disabled")


def create_app(check: Callable[[], bool] = probe_database) -> FastAPI:
    app = FastAPI(title="SignLab development", version="1", docs_url=None, redoc_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "api"])
    private = APIRouter(dependencies=[Depends(authorize)])

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, error: RequestValidationError) -> JSONResponse:
        return JSONResponse({"detail": "invalid_contract"}, status_code=422)

    @app.get("/health")
    def health() -> dict[str, str]:
        if not check():
            raise HTTPException(503, "database_unavailable")
        return {"api": "ok", "postgres": "ok"}

    # Only this event loop accesses the slot. Transitions must stay free of await points.
    current: Run | None = None
    pending: Assignment | None = None

    @private.get("/runs")
    async def runs() -> list[Run]:
        return [current] if current else []

    @private.post("/runs", status_code=202)
    async def submit(manifest: SyntheticInput) -> Run:
        nonlocal current, pending
        if current and current.status != "succeeded":
            raise HTTPException(429, "queue_full")
        pending = Assignment(run_id=uuid4().hex, manifest=manifest)
        current = Run(run_id=pending.run_id, status="queued")
        return current

    @private.post("/queue/claim", response_model=Assignment, responses={204: {}})
    async def claim() -> Assignment | Response:
        nonlocal pending
        if pending is None or current is None:
            return Response(status_code=204)
        job, pending = pending, None
        current.status = "running"
        return job

    @private.post("/queue/{run_id}/complete")
    async def complete(run_id: str, result: SyntheticOutput) -> Run:
        if current is None or current.run_id != run_id or current.status != "running":
            raise HTTPException(409, "unexpected_result")
        current.status = "succeeded"
        current.result = result
        return current

    app.include_router(private)
    return app
