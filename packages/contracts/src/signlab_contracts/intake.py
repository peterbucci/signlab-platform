"""Path-free #23 worker contracts. No participant tokens or source locators on the wire."""

from typing import Annotated, Literal

from pydantic import Field, model_validator

from .jobs import Digest, Identifier, Ticket, Wire

Stream = Literal["hands", "pose"]
Label = Literal["yes", "no", "hello", "please", "thank you"]
Name = Annotated[str, Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,55}$")]
Streams = Annotated[list[Stream], Field(min_length=1, max_length=2)]


class SourceRef(Wire):
    id: Digest
    sha256: Digest
    size: int = Field(gt=0, le=64 * 1024 * 1024)
    label: Label
    signer: Digest | None
    session: Digest | None
    frames: int | None = Field(default=None, ge=1, le=18000)


class Development(Wire):
    permission: Digest
    coordinates: Literal["unmirrored-image-xyz"]
    partitions: list[Literal["train", "validation"]] = Field(min_length=10, max_length=63)


class Offer(Wire):
    development: Development | None = None
    format: Literal["studio-source/1"]
    dataset: Name
    origin: Literal["synthetic", "licensed", "participant"]
    permission: Digest
    use: Literal["extraction"]
    route: Literal["raw", "video"]
    duplicates: int = Field(ge=0)
    excluded: int = Field(ge=0)
    missing_files: int = Field(ge=0)
    unmatched: int = Field(ge=0)
    clips: list[SourceRef] = Field(min_length=1, max_length=63)

    @model_validator(mode="after")
    def consistent(self) -> "Offer":
        if len({c.sha256 for c in self.clips}) != len(self.clips) or any(
            (self.route == "raw") != (c.frames is not None)
            or (self.route == "video" and not (c.signer and c.session))
            for c in self.clips
        ):
            raise ValueError("inconsistent_inventory")
        if self.development and (
            len(self.clips) != len(self.development.partitions)
            or any(not c.signer or not c.session for c in self.clips)
        ):
            raise ValueError("missing_groups")
        return self


class Intake(Wire):
    format: Literal["studio-extract/1"]
    stage: Literal["extraction"]
    handler: Literal["raw", "video"]
    manifest_id: Digest
    streams: Streams
    total: int = Field(ge=1, le=63)


class IntakeClaim(Ticket):
    job_id: Identifier
    attempt_id: Identifier
    request: Intake


class Unit(Wire):
    ordinal: int = Field(ge=0, lt=63)
    source: Digest
    stream: Stream
    version: Digest
    task: Digest | None
    sha256: Digest
    size: int = Field(gt=0)
    frames: int = Field(gt=0)
    detected: int = Field(ge=0)
    missing_shoulders: int | None = Field(ge=0)
    cached: bool


class Published(Wire):
    format: Literal["studio-streams/1"]
    job_id: Identifier
    attempt_id: Identifier
    request: Intake
    units: list[Unit] = Field(min_length=1, max_length=126)


class FailedClips(Ticket):
    ordinals: list[Annotated[int, Field(ge=0, lt=63)]] = Field(min_length=1, max_length=63)
