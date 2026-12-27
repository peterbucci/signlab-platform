"""The model editor sends settings, never graph code, arrays or checkpoints."""

from typing import Annotated, Any, Literal, Self

from pydantic import Field, model_validator

from .architectures import Architecture
from .jobs import Digest, Identifier, Wire
from .presets import presets

VOCABULARY = ("hello", "no", "please", "thank you", "yes")
Seed = Annotated[int, Field(ge=0, lt=2**32)]


def desktop_layout() -> dict[str, Any]:
    """JSON representation of #102 for the lightweight API. Compared with registry.baseline in CI."""
    plan = presets()["A"]
    return {
        "plan_sha256": plan.sha256,
        "shape": list(plan.shape),
        "channels": list(plan.channels),
        "streams": list(plan.streams),
        "primary": plan.primary,
        "max_gap_us": plan.max_gap_us,
        "max_age_us": plan.max_age_us,
        "requires_mask": False,
    }


class Policy(Wire):
    # The validated fit loop has no knobs for these constants.
    optimizer: Literal["adam"]
    learning_rate: float = Field(ge=0.0003, le=0.0003, allow_inf_nan=False)
    batch_size: Literal[32]
    patience: Literal[8]
    monitor: Literal["val_accuracy"]
    threads: Literal[1]
    epochs: int = Field(ge=1, le=30)
    seeds: list[Seed] = Field(min_length=1, max_length=8)

    @model_validator(mode="after")
    def distinct(self) -> Self:
        if len(set(self.seeds)) != len(self.seeds):
            raise ValueError("Repeated seed")
        return self


class Options(Wire):
    architecture: Architecture
    training: Policy


class Binding(Wire):
    processed_id: Identifier
    dataset_version: Digest
    output_sha256: Digest
    split: Digest
    order: Digest
    eligible_sha256: Digest
    sources: Digest
    code: Digest
    adapter: Digest
    permission: Digest
    statistics: None
    dtype: Literal["float32-le"]
    label_order: list[str]
    features: dict[str, Any]

    @model_validator(mode="after")
    def desktop(self) -> Self:
        if tuple(self.label_order) != VOCABULARY or self.features != desktop_layout():
            raise ValueError("Requires the frozen corrected v2 layout and vocabulary")
        return self


class Configuration(Options):
    format: Literal["studio-model/1"]
    binding: Binding
