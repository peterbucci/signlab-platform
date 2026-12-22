"""Wire format for the developer smoke test. No files, URLs or operator selection."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Sample = Annotated[int, Field(ge=-1000, le=1000)]
Delta = Annotated[int, Field(ge=-2000, le=2000)]


class SyntheticInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    format: Literal["signlab-synthetic/1"]
    samples: list[Sample] = Field(min_length=2, max_length=64)


class SyntheticOutput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    format: Literal["signlab-deltas/1"]
    deltas: list[Delta] = Field(min_length=1, max_length=63)


class Assignment(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    run_id: str = Field(pattern="^[0-9a-f]{32}$")
    manifest: SyntheticInput
