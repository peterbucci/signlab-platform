"""Ordered feature recipes. Version 1 consumes synchronized, unmirrored image streams."""

from __future__ import annotations

import hashlib
import json
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

_POINT = r"^(?:(?:primary|secondary)\.(?:[0-9]|1[0-9]|20)|pose\.(?:[0-9]|[12][0-9]|3[0-2]))$"
PointName = Annotated[str, Field(pattern=_POINT)]
Hand = Literal["primary", "secondary"]
References = Literal["image", "primary-wrist", "secondary-wrist", "shoulders", "torso"]
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


class _Contract(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True, hide_input_in_errors=True)


class Group(_Contract):
    kind: Literal["desktop-v1", "desktop-v2", "position", "distance", "orientation"]
    hand: Hand = "primary"
    points: tuple[PointName, ...] = Field(default=(), max_length=75)
    reference: References | PointName = "image"
    scale: Literal["none", "primary-hand", "secondary-hand", "shoulder-width"] = "none"
    axes: Literal["xy", "xyz"] = "xy"
    derivative: Literal[0, 1, 2] = 0

    @field_validator("derivative", mode="before")
    @classmethod
    def integer_order(cls, value: object) -> object:
        if type(value) is not int:
            raise ValueError("Derivative order must be an integer")
        return value

    @model_validator(mode="after")
    def geometry(self) -> Self:
        if self.kind.startswith("desktop-"):
            if (
                self.points
                or self.reference != "image"
                or self.scale != "none"
                or self.axes != "xy"
                or self.derivative
            ):
                raise ValueError("Desktop position and velocity channels are indivisible")
            return self
        if self.hand != "primary" or not self.points:
            raise ValueError("Specify each landmark by stream and point number")
        if self.kind == "orientation":
            if len(self.points) != 4 or self.axes != "xy" or self.scale != "none":
                raise ValueError("Orientation needs two unscaled image-plane vectors")
            a, b, c, d = self.points
            if a == b or c == d:
                raise ValueError("A vector needs two distinct endpoints")
        elif len(set(self.points)) != len(self.points):
            raise ValueError("Repeated landmark")
        if self.kind == "distance" and len(self.points) != 2:
            raise ValueError("Select two points for distance")
        if self.kind != "position" and self.reference != "image":
            raise ValueError("Vector geometry has no separate position origin")
        if self.axes == "xyz":
            origins = {p.split(".")[0] for p in self.points}
            if self.reference in ("shoulders", "torso"):
                origins.add("pose")
            elif self.reference != "image":
                origins.add(self.reference.split(".")[0].removesuffix("-wrist"))
            if len(origins) != 1:
                raise ValueError("Different depth origins require shared image XY")
        return self

    @property
    def needs_pose(self) -> bool:
        return (
            self.reference in ("shoulders", "torso")
            or self.scale == "shoulder-width"
            or any(point.startswith("pose.") for point in (*self.points, self.reference))
        )

    def layout(self, index: int) -> tuple[str, ...]:
        if self.kind.startswith("desktop-"):
            return tuple(
                f"{self.hand}.{point}.{motion}.{axis}"
                for motion in ("position", "velocity")
                for point in range(21)
                for axis in "xyz"
            )
        prefix = f"g{index}.d{self.derivative}"
        if self.kind == "distance":
            return (f"{prefix}.distance",)
        if self.kind == "orientation":
            return (f"{prefix}.cos", f"{prefix}.sin")
        return tuple(f"{prefix}.{point}.{axis}" for point in self.points for axis in self.axes)


class FeaturePlan(_Contract):
    format: Literal["signlab-feature-plan/1"] = "signlab-feature-plan/1"
    primary: Literal["longest", "left", "right"] = "longest"
    max_gap_us: int = Field(default=100_000, ge=1, le=100_000)
    max_age_us: int = Field(default=50_000, ge=0, le=100_000)
    groups: tuple[Group, ...] = Field(min_length=1, max_length=32)

    @model_validator(mode="after")
    def check_order(self) -> Self:
        if self.max_age_us > self.max_gap_us:
            raise ValueError("Maximum age exceeds the gap limit")
        if len(set(self.groups)) != len(self.groups):
            raise ValueError("Duplicate feature group")
        desktop = [g.hand for g in self.groups if g.kind.startswith("desktop-")]
        if len(desktop) != len(set(desktop)):
            raise ValueError("A hand cannot use two desktop plans")
        return self

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.canonical()).hexdigest()

    def canonical(self) -> bytes:
        return json.dumps(self.model_dump(), sort_keys=True, separators=(",", ":")).encode()

    @property
    def streams(self) -> tuple[str, ...]:
        return ("hands", "pose") if any(g.needs_pose for g in self.groups) else ("hands",)

    @property
    def channels(self) -> tuple[str, ...]:
        return tuple(c for i, group in enumerate(self.groups) for c in group.layout(i))

    @property
    def shape(self) -> tuple[int, int]:
        return (30, len(self.channels))


class Stage(_Contract):
    name: str
    shape: tuple[int, ...]
    valid: int
    total: int


class Preview(_Contract):
    format: Literal["signlab-feature-preview/1"] = "signlab-feature-preview/1"
    plan_sha256: Digest
    streams: tuple[str, ...]
    shape: tuple[int, int]
    channels: tuple[str, ...]
    valid: int
    total: int
    excluded: int
    estimated_bytes: int
    stages: tuple[Stage, ...]


def parse_plan(raw: bytes) -> FeaturePlan:
    """Strict JSON boundary shared by editable plans and saved versions."""

    def fields(pairs: list[tuple[str, object]]) -> dict[str, object]:
        if len(dict(pairs)) != len(pairs):
            raise ValueError("Duplicate plan field")
        return dict(pairs)

    if len(raw) > 128_000:
        raise ValueError("Oversized feature plan")
    try:
        json.loads(raw, object_pairs_hook=fields)
    except RecursionError as error:
        raise ValueError("Excessive recipe nesting") from error
    return FeaturePlan.model_validate_json(raw)
