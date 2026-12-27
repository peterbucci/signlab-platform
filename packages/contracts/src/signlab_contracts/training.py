"""Managed development fits. No user-supplied file names, graph code or hyperparameter overrides."""

from typing import Annotated, Literal

from pydantic import Field

from .jobs import Digest, Identifier, Ticket, Wire
from .model_stage import Configuration, Seed

EpochNumber = Annotated[int, Field(ge=1, le=30)]
Rate = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
Loss = Annotated[float, Field(ge=0, allow_inf_nan=False)]
Version = Annotated[str, Field(pattern=r"^[0-9][0-9.a-z+_-]{0,31}$")]
MAX_CHECKPOINT = 96 * 1024 * 1024
MAX_MANIFEST = 32768


class FitRequest(Wire):
    format: Literal["studio-train/1"]
    handler: Literal["fit"]
    stage: Literal["training"]
    configuration_id: Identifier
    configuration_sha256: Digest
    processed_id: Identifier
    seed: Seed
    total: EpochNumber
    run_id: Identifier


class FitClaim(Ticket):
    job_id: Identifier
    attempt_id: Identifier
    request: FitRequest


class FitInput(Wire):
    configuration: Configuration
    build: Identifier
    source: Digest


class Epoch(Wire):
    epoch: EpochNumber
    loss: Loss
    accuracy: Rate
    val_loss: Loss
    val_accuracy: Rate
    best: EpochNumber


class Update(Ticket):
    metrics: Epoch


class Runtime(Wire):
    python: Version
    keras: Version
    tensorflow: Version
    numpy: Version
    code: Digest
    deterministic: Literal[True]
    threads: Literal[1]


class Certificate(Wire):
    format: Literal["studio-checkpoint/1"]
    job_id: Identifier
    attempt_id: Identifier
    request: FitRequest
    source: Digest
    build: Identifier
    split: Digest
    order: Digest
    output_sha256: Digest
    checkpoint: Digest
    weights: Digest
    size: int = Field(gt=0, le=MAX_CHECKPOINT)
    graph: Digest
    parameters: int = Field(gt=0)
    initial: Digest
    weights_changed: bool
    reload_error: float = Field(ge=0, le=0.000001, allow_inf_nan=False)
    training_ms: float = Field(gt=0, allow_inf_nan=False)
    runtime: Runtime


class Trained(Certificate):
    epochs: list[Epoch] = Field(min_length=1, max_length=30)
