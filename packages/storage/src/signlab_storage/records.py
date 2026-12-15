"""Portable metadata. Only a Source request contains a location."""

import hashlib
import json
import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal, Protocol


class StorageError(Exception):
    """Stable, path-free failure for CLI and service boundaries."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def encode(value: object) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def digest(value: object) -> str:
    return hashlib.sha256(encode(value)).hexdigest()


def check_id(value: str) -> None:
    if not isinstance(value, str) or not re.fullmatch("[a-f0-9]{64}", value):
        raise StorageError("invalid_id")


def check_token(value: str) -> None:
    if not isinstance(value, str) or not re.fullmatch("[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}", value):
        raise StorageError("invalid_metadata")


@dataclass(frozen=True, kw_only=True)
class Provenance:
    origin: str | None = None
    permission_id: str | None = None
    permitted_uses: tuple[str, ...] | None = None
    extraction_version: str | None = None
    quality: str | None = None

    def __post_init__(self) -> None:
        for value in (self.origin, self.permission_id, self.extraction_version, self.quality):
            if value is not None:
                check_token(value)
        if self.permitted_uses is not None:
            if not isinstance(self.permitted_uses, (list, tuple)):
                raise StorageError("invalid_metadata")
            for use in self.permitted_uses:
                check_token(use)
            object.__setattr__(self, "permitted_uses", tuple(self.permitted_uses))


@dataclass(frozen=True)
class Source(Provenance):
    relative_path: str
    kind: Literal["recording", "landmarks", "model"]


@dataclass(frozen=True)
class Artifact(Provenance):
    id: str
    kind: str
    sha256: str
    size_bytes: int


@dataclass(frozen=True)
class Registration:
    artifact: Artifact
    status: Literal["new", "duplicate", "existing"]


@dataclass(frozen=True)
class Dataset:
    version: str
    inputs: dict[str, object]
    output: Artifact


class ArtifactStore(Protocol):
    """Providers publish a complete version once and return the verified winner."""

    def verify(self, artifact_id: str) -> Artifact: ...
    def read(self, artifact_id: str) -> bytes: ...
    def manifest(self, version: str) -> Dataset | None: ...
    def commit(self, inputs: dict[str, object], chunks: Iterable[bytes]) -> Dataset: ...
    def save_link(self, link: dict[str, object]) -> str: ...
    def read_link(self, key: str) -> dict[str, object]: ...
