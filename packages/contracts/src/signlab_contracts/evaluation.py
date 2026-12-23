"""Closed, generated independent benchmarks. No URI, private corpus or arbitrary split selector."""

import hashlib
import json
import struct
from functools import lru_cache
from statistics import fmean
from typing import Annotated, Literal, Self

from pydantic import Field, model_validator

from .intake import Offer
from .jobs import Digest, Identifier, Ticket, Wire
from .model_stage import VOCABULARY, desktop_layout
from .training import FitInput, Loss, Rate, Runtime, Trained

Cohort = Literal["generated-a", "generated-b"]
COHORTS: tuple[Cohort, ...] = ("generated-a", "generated-b")
COUNT = 20
# Verified v2 goldens for the two closed generated cohorts. A changed transform
# needs a new protocol version, even if it emits the same shape.
TENSORS = {
    "generated-a": "68a1b4b91040c45de5687cce99fc3e97a112f9311b91bf79810cffbce2027662",
    "generated-b": "1e3bfe339950c437747467bf2673ffa8f02837b41962d75d7c0684c8998618c2",
}


def pin(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def landmarks(key: Cohort, i: int) -> bytes:
    """Generate independent XYZ tracks in little-endian float32 without a platform PRNG."""
    if key not in COHORTS or not 0 <= i < COUNT:
        raise ValueError("Unknown recording")
    motion = hashlib.sha256(f"generated-v1/{key}/{i}".encode()).digest()
    length = 33 + motion[0] % 12
    return b"".join(
        struct.pack(
            "<fff",
            0.32 + 0.004 * j + t * (1 + motion[1] % 5) * 0.001 + 0.001 * ((j * t + motion[2]) % 11),
            0.64 - 0.006 * j + 0.001 * ((t * (i % 5 + 1) + j * j + motion[3]) % 19),
            -0.002 * j - 0.001 * ((t * j + motion[4]) % 9),
        )
        for t in range(length)
        for j in range(21)
    )


@lru_cache(maxsize=2)
def members(key: Cohort) -> tuple[tuple[str, str, str, str], ...]:
    return tuple(
        (
            pin(f"{key}-person-{i // 5}"),
            pin(f"{key}-session-{i // 5}"),
            hashlib.sha256(landmarks(key, i)).hexdigest(),
            VOCABULARY[i % 5],
        )
        for i in range(COUNT)
    )


def separate(key: Cohort, source: Offer) -> None:
    if (
        not source.development
        or source.origin != "synthetic"
        or source.unmatched
        or source.missing_files
    ):
        raise ValueError("Unapproved source")
    known = {v for c in source.clips for v in (c.signer, c.session, c.id, c.sha256)}
    for signer, session, recording, _ in members(key):
        if known.intersection((signer, session, recording)):
            raise ValueError("Development group overlap")


class Protocol(Wire):
    cohort: Cohort
    dataset: Digest
    protocol: Digest
    plan: Digest
    labels: list[str]


def policy(key: Cohort) -> Protocol:
    layout = desktop_layout()
    dataset = pin(["generated-independent/1", key, members(key)])
    return Protocol(
        cohort=key,
        dataset=dataset,
        plan=layout["plan_sha256"],
        labels=list(VOCABULARY),
        protocol=pin(
            [
                "independent/1",
                dataset,
                layout,
                VOCABULARY,
                TENSORS[key],
                "all-or-fail",
                "first-argmax",
                "macro-zero",
                "cpu-1-warmup-batch-1",
                "generated-aggregate-only",
            ]
        ),
    )


class Selection(Protocol):
    model_id: Identifier
    checkpoint: Digest
    purpose: Literal["independent-generated"]

    @model_validator(mode="after")
    def frozen(self) -> Self:
        rule = policy(self.cohort)
        if self.model_dump(include=set(Protocol.model_fields)) != rule.model_dump():
            raise ValueError("Unknown or incompatible protocol")
        return self


class ScoreRequest(Selection):
    format: Literal["studio-evaluate/1"]
    handler: Literal["score"]
    stage: Literal["evaluation"]
    total: Literal[20]
    revision: Identifier
    checkpoint_id: Identifier
    bundle: Digest
    run: Identifier
    split: Digest
    configuration: Digest


class ScoreClaim(Ticket):
    job_id: Identifier
    attempt_id: Identifier
    request: ScoreRequest


class ScoreInput(Wire):
    fit: FitInput
    trained: Trained


class Scores(Wire):
    precision: Rate
    recall: Rate
    f1: Rate


class Breakdown(Scores):
    support: int = Field(ge=1, le=COUNT)


Row = Annotated[list[Annotated[int, Field(ge=0, le=COUNT)]], Field(min_length=5, max_length=5)]


class Metrics(Wire):
    confusion: list[Row] = Field(min_length=5, max_length=5)
    accuracy: Rate
    macro: Scores
    per_class: list[Breakdown] = Field(min_length=5, max_length=5)
    median_ms: Loss
    p95_ms: Loss
    missing: Literal[0]
    excluded: Literal[0]
    failed: Literal[0]

    @model_validator(mode="after")
    def consistent(self) -> Self:
        rows, macro, accuracy = measures(self.confusion)
        if (rows, macro, accuracy) != (
            self.per_class,
            self.macro,
            self.accuracy,
        ) or self.p95_ms < self.median_ms:
            raise ValueError("Invalid summary")
        return self


def measures(matrix: list[list[int]]) -> tuple[list[Breakdown], Scores, float]:
    rows = []
    correct = 0
    for i, row in enumerate(matrix):
        support = sum(row)
        if support != COUNT // len(VOCABULARY):
            raise ValueError("Partial evaluation")
        predicted = sum(r[i] for r in matrix)
        correct += row[i]
        rows.append(
            Breakdown(
                support=support,
                precision=row[i] / predicted if predicted else 0.0,
                recall=row[i] / support,
                f1=2 * row[i] / (support + predicted),
            )
        )
    macro = Scores(
        precision=fmean(x.precision for x in rows),
        recall=fmean(x.recall for x in rows),
        f1=fmean(x.f1 for x in rows),
    )
    return rows, macro, correct / COUNT


class Report(Wire):
    format: Literal["independent-report/1"]
    job_id: Identifier
    attempt_id: Identifier
    request: ScoreRequest
    tensor: Digest
    runtime: Runtime
    scorer: Digest
    metrics: Metrics

    @model_validator(mode="after")
    def verified_tensor(self) -> Self:
        if self.tensor != TENSORS[self.request.cohort]:
            raise ValueError("Unverified evaluation input")
        return self
