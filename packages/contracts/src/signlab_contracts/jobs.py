"""Version 1 is an isolated fixture namespace. No private locators or ML dispatch."""

import hashlib
import json
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, RootModel

from .synthetic import SyntheticInput, SyntheticOutput

Digest = Annotated[str, Field(pattern="^[a-f0-9]{64}$")]
Identifier = Annotated[str, Field(pattern="^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$")]


class Wire(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class Task(Wire):
    format: Literal["signlab-job/1"]
    handler: Literal["synthetic"]
    max_attempts: int = Field(ge=1, le=3)
    threads: int = Field(ge=1, le=1)
    manifest: SyntheticInput


class Extraction(Task):
    stage: Literal["extraction"]
    dataset_version_id: Literal["fixture:raw:1"]
    extractor: Literal["fixture:hand:1"]


class Preparation(Task):
    stage: Literal["preprocessing"]
    extraction_id: Literal["fixture:points:1"]
    plan: Literal["fixture:deltas:1"]
    # Pacing lets operators inspect real units of work during a synthetic check.
    pace_ms: int = Field(default=0, ge=0, le=500)
    split_id: Literal["fixture:split:1"]


class Training(Task):
    stage: Literal["training"]
    preprocessing_id: Literal["fixture:processed:1"]
    model: Literal["fixture:model:1"]
    split_id: Literal["fixture:split:1"]
    seed: int = Field(ge=0, le=2147483647)


class Evaluation(Task):
    stage: Literal["evaluation"]
    model_id: Literal["fixture:bundle:1"]
    dataset_version_id: Literal["fixture:raw:1"]
    split_id: Literal["fixture:split:1"]
    scope: Literal["validation", "independent"]


class Export(Task):
    stage: Literal["export"]
    model_id: Literal["fixture:bundle:1"]
    target: Literal["fixture:report:1"]


Job = Annotated[
    Extraction | Preparation | Training | Evaluation | Export, Field(discriminator="stage")
]


class JobRequest(RootModel[Job]):
    pass


def fingerprint(job: Job) -> str:
    raw = json.dumps(job.model_dump(exclude_defaults=True), sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()


class Ticket(Wire):
    token: Identifier


class Progress(Ticket):
    format: Literal["signlab-progress/1"]
    completed: int = Field(ge=1, le=63)
    total: int = Field(ge=1, le=63)


class JobEvent(Wire):
    seq: int = Field(ge=1)
    ordinal: int | None
    attempt_id: Identifier | None
    occurred_at: str = Field(max_length=40)
    kind: Literal[
        "submitted",
        "claimed",
        "progress",
        "expired",
        "cancelled",
        "transient",
        "invalid_output",
        "handler_error",
        "succeeded",
    ]
    status: Literal["queued", "running", "cancelled", "failed", "succeeded"]
    completed: int | None
    total: int | None


class Claim(Ticket):
    job_id: Identifier
    attempt_id: Identifier
    request: Job


class Failure(Ticket):
    reason: Literal["transient", "handler_error", "invalid_output"]


class Completion(Ticket):
    sha256: Digest


class Receipt(Wire):
    format: Literal["signlab-receipt/1"]
    job_id: Identifier
    attempt_id: Identifier
    request_sha256: Digest
    result: SyntheticOutput
