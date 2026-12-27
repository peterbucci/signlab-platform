"""Reference-only dispatch and bounded metadata for managed preprocessing."""

from typing import Literal

from pydantic import Field

from .features import FeaturePlan, Preview
from .intake import Stream
from .jobs import Digest, Identifier, Ticket, Wire


class Input(Wire):
    ordinal: int = Field(ge=0, lt=63)
    stream: Stream
    extraction_id: Identifier
    version: Digest


class Recipe(Wire):
    plan: FeaturePlan
    inputs: list[Input] = Field(min_length=1, max_length=126)


class Request(Wire):
    format: Literal["studio-prepare/1"]
    stage: Literal["preprocessing"]
    handler: Literal["preview", "build"]
    batch: Identifier
    receipt: Digest
    manifest_id: Digest
    binding: Digest
    plan_sha256: Digest
    sample: int | None = Field(ge=0, lt=63)
    total: int = Field(ge=1, le=63)
    expected: Digest | None
    preview: Identifier | None

    @property
    def direct_build(self) -> bool:
        return self.handler == "build" and self.preview is None


class PrepareClaim(Ticket):
    job_id: Identifier
    attempt_id: Identifier
    request: Request


class Pins(Wire):
    split: Digest
    code: Digest
    adapter: Digest
    order: Digest
    eligible: list[int] = Field(min_length=10, max_length=63)
    train: int = Field(ge=5)
    validation: int = Field(ge=5)
    masked: bool
    statistics: None = None


class Output(Wire):
    version: Digest
    sha256: Digest
    size: int = Field(gt=0)
    cache_hit: bool


class Report(Wire):
    format: Literal["studio-features/1"]
    job_id: Identifier
    attempt_id: Identifier
    request: Request
    pins: Pins
    preview: Preview | None
    output: Output | None
