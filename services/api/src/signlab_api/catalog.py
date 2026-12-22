"""Local operator catalog. The queue's service token cannot read research metadata."""

import os
import secrets
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from signlab_storage import queries


def reader(
    request: Request,
    response: Response,
    credentials: Annotated[
        HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))
    ],
) -> None:
    token = os.environ.get("SIGNLAB_CATALOG_TOKEN")
    if (
        not token
        or not credentials
        or not secrets.compare_digest(credentials.credentials.encode(), token.encode())
    ):
        raise HTTPException(401, "unauthorized")
    if request.headers.get("origin"):
        raise HTTPException(403, "browser_access_disabled")
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(prefix="/catalog", dependencies=[Depends(reader)])
Limit = Annotated[int, Query(ge=1, le=100)]
ArtifactId = Annotated[str, Field(pattern=r"^(processed-)?[a-f0-9]{64}$")]
Status = Literal["planned", "running", "succeeded", "failed", "cancelled"]


class Page[T](BaseModel):
    items: list[T]
    next_cursor: str | None


class Summary(BaseModel):
    id: UUID
    display_name: str
    origin: Literal["archive", "studio"]
    record_id: str | None
    source_run_id: str | None
    status: Status
    model_key: str
    seed: int | None
    source_availability: str | None
    started_at: datetime | None
    finished_at: datetime | None
    configuration_id: UUID
    config_sha256: str
    revision_id: UUID
    experiment_id: UUID
    preprocessing_id: UUID | None
    sweep_id: UUID | None


class Detail(Summary):
    source_revision: str | None
    source_sha256: str | None
    metrics: dict[str, Any]
    validity: dict[str, Any]


class Dataset(BaseModel):
    dataset_id: UUID
    display_name: str
    version_id: UUID
    preprocessing_id: UUID
    source_sha256: str
    manifest_sha256: str
    plan_sha256: str
    statistics_sha256: str | None
    split_sha256: str | None
    output_id: ArtifactId
    code_revision: str


class Artifact(BaseModel):
    id: ArtifactId
    kind: str
    sha256: str
    size_bytes: int
    state: Literal["verified", "missing", "incompatible"] | None
    checked_at: datetime | None


class Report(BaseModel):
    id: UUID
    name: str
    format: str
    sha256: str
    scope: Literal["development-only"]


class ReportDetail(Report):
    summary: dict[str, Any]


def fetch(resource: queries.Resource, limit: int, **kwargs: Any) -> list[dict[str, Any]]:
    try:
        return queries.read(resource, limit, **kwargs)
    except psycopg.Error as error:
        raise HTTPException(503, "catalog_unavailable") from error


def page[T: BaseModel](
    schema: type[T], resource: queries.Resource, limit: int, **kwargs: Any
) -> Page[T]:
    rows = fetch(resource, limit + 1, **kwargs)
    key = queries.VIEWS[resource][1]
    cursor = str(rows[limit - 1][key]) if len(rows) > limit else None
    return Page(items=[schema.model_validate(row) for row in rows[:limit]], next_cursor=cursor)


def one[T: BaseModel](model: type[T], resource: queries.Resource, key: UUID | str) -> T:
    rows = fetch(resource, 1, detail=key)
    if not rows:
        raise HTTPException(404, "unknown_record")
    return model.model_validate(rows[0])


@router.get("/runs")
def runs(
    limit: Limit = 25,
    after: UUID | None = None,
    status: Status | None = None,
    model: Annotated[str | None, Query(max_length=100)] = None,
    q: Annotated[str | None, Query(max_length=120)] = None,
) -> Page[Summary]:
    return page(Summary, "runs", limit, after=after, status=status, model=model, search=q)


@router.get("/runs/{run_id}")
def run(run_id: UUID) -> Detail:
    return one(Detail, "runs", run_id)


@router.get("/datasets")
def datasets(limit: Limit = 25, after: UUID | None = None) -> Page[Dataset]:
    return page(Dataset, "datasets", limit, after=after)


@router.get("/datasets/{preprocessing_id}")
def dataset(preprocessing_id: UUID) -> Dataset:
    return one(Dataset, "datasets", preprocessing_id)


@router.get("/artifacts")
def artifacts(limit: Limit = 25, after: ArtifactId | None = None) -> Page[Artifact]:
    return page(Artifact, "artifacts", limit, after=after)


@router.get("/artifacts/{artifact_id}")
def artifact(artifact_id: ArtifactId) -> Artifact:
    return one(Artifact, "artifacts", artifact_id)


@router.get("/reports")
def reports(limit: Limit = 25, after: UUID | None = None) -> Page[Report]:
    return page(Report, "reports", limit, after=after)


@router.get("/reports/{report_id}")
def report(report_id: UUID) -> ReportDetail:
    return one(ReportDetail, "reports", report_id)
