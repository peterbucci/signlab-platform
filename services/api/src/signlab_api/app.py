"""Read-only catalog and durable synthetic job dispatch."""

from collections.abc import Callable

import psycopg
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.middleware.base import RequestResponseEndpoint
from starlette.middleware.trustedhost import TrustedHostMiddleware

from signlab_api.catalog import router as catalog
from signlab_api.evaluation import router as evaluation
from signlab_api.jobs import router as jobs
from signlab_api.model_stage import router as model_stage
from signlab_api.monitor import router as monitor
from signlab_api.prepare import router as prepare
from signlab_api.studio import router as studio
from signlab_api.training import router as training

CATALOG_VERSION = 13


def probe_database() -> bool:
    # Standard libpq environment. Keep connection and query failures out of responses.
    try:
        with psycopg.connect(connect_timeout=2, options="-c statement_timeout=2000") as db:
            history = db.execute("SELECT count(*),max(version) FROM catalog_migration").fetchone()
            return history == (CATALOG_VERSION, CATALOG_VERSION)
    except psycopg.Error:
        return False


def create_app(check: Callable[[], bool] = probe_database) -> FastAPI:
    app = FastAPI(title="SignLab development", version="1", docs_url=None, redoc_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "api"])

    @app.middleware("http")
    async def bound_body(request: Request, call_next: RequestResponseEndpoint) -> Response:
        # Cap buffered JSON before FastAPI parses it. Both clients use fixed-length POSTs.
        if request.method == "POST":
            size = request.headers.get("content-length", "")
            if not size.isdecimal() or "transfer-encoding" in request.headers:
                return JSONResponse({"detail": "length_required"}, status_code=411)
            recipe = request.url.path.startswith(
                "/monitor/experiments/"
            ) and request.url.path.endswith("/prepare")
            if len(size) > 5 or int(size) > (65536 if recipe else 4096):
                return JSONResponse({"detail": "input_too_large"}, status_code=413)
        return await call_next(request)

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, error: RequestValidationError) -> JSONResponse:
        return JSONResponse({"detail": "invalid_contract"}, status_code=422)

    @app.get("/health")
    def health() -> dict[str, str]:
        if not check():
            raise HTTPException(503, "database_unavailable")
        return {"api": "ok", "postgres": "ok"}

    app.include_router(jobs)
    app.include_router(monitor)
    app.include_router(studio)
    app.include_router(prepare)
    app.include_router(model_stage)
    app.include_router(training)
    app.include_router(evaluation)
    app.include_router(catalog)
    return app
