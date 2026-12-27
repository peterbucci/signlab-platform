"""Resolve verified Prepare receipts. No training imports, graph execution or job submission."""

import hashlib
import os
from pathlib import Path
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field
from signlab_contracts.jobs import Digest, Identifier
from signlab_contracts.model_stage import (
    VOCABULARY,
    Binding,
    Configuration,
    Options,
    desktop_layout,
)
from signlab_contracts.prepare import Recipe, Report
from signlab_contracts.presets import presets
from signlab_storage import StorageError, jobs
from signlab_storage.files import source_path
from signlab_storage.records import digest, encode

from .jobs import query
from .monitor import session
from .prepare import recipe_for, verify_report
from .studio import check_receipt, manifest, private

router = APIRouter(prefix="/monitor/experiments", dependencies=[Depends(session)])


class Draft(Options):
    job: Identifier
    processed_id: Identifier
    fingerprint: Digest
    previous: int = Field(ge=0)


class Version(BaseModel):
    id: UUID
    ordinal: int
    sha256: Digest
    job: UUID
    processed_id: UUID
    inherited: bool
    options: Options


class Workspace(BaseModel):
    job: UUID | None = None
    binding: Binding | None = None
    fingerprint: Digest | None = None
    problem: str | None = None
    train: int = 0
    validation: int = 0
    history: list[Version]


class Saved(BaseModel):
    id: UUID
    ordinal: int


def verify_order(doc: Report, recipe: Recipe, processed_id: str) -> Binding:
    """Match #25's frozen members, including excluded rows, against the approved source."""
    pins = doc.pins
    req = doc.request
    store = private()
    offer = manifest(req.manifest_id)
    approval = offer.development
    if not approval or not doc.output:
        raise ValueError
    split = store.read_link(pins.split)
    projection = store.read_link(pins.order)
    arm = projection["manifest"]
    members = split["members"]
    if not isinstance(arm, dict) or not isinstance(members, list):
        raise TypeError
    samples = arm["samples"]
    if (
        len(members) != len(offer.clips)
        or projection["format"] != "studio-projection/1"
        or projection["contract"] != desktop_layout()
        or arm["purpose"] != "development"
        or arm["format"] != "signlab-desktop-training/1"
        or arm["plan"] != req.plan_sha256
        or arm["label_order"] != list(VOCABULARY)
        or len(samples) != len(pins.eligible)
        or split["format"] != "signlab-split/1"
        or split["grouping"] != "explicit"
        or split["unknown_sessions"] != 0
        or split["context_sha256"]
        != digest({k: v for k, v in arm.items() if k not in ("samples", "plan")})
        or split["validation_sha256"]
        != digest([s for s in samples if s["partition"] == "validation"])
    ):
        raise ValueError
    groups: dict[tuple[str, str], str] = {}
    classes: dict[str, set[str]] = {"train": set(), "validation": set()}
    by_index = dict(zip(pins.eligible, samples, strict=True))
    hands = {r.ordinal: r.version for r in recipe.inputs if r.stream == "hands"}
    for i, clip in enumerate(offer.clips):
        side = approval.partitions[i]
        if members[i] != {
            "origin": offer.origin,
            "partition": side,
            "clip": digest(["clip", hands[i]]),
            "recording": digest(["recording", clip.id]),
            "exclusion": None if i in by_index else "too-short",
        }:
            raise ValueError
        for kind, key in (
            ("signer", clip.signer),
            ("session", clip.session),
            ("recording", clip.id),
        ):
            if not key or groups.setdefault((kind, key), side) != side:
                raise ValueError
        if i in by_index:
            row = by_index[i]
            if (
                row["artifact_id"],
                row["label"],
                row["partition"],
                row["signer_id"],
                row["session_id"],
                row["recording_id"],
            ) != (hands[i], clip.label, side, clip.signer, clip.session, clip.id):
                raise ValueError
            classes[side].add(clip.label)
    if any(labels != set(VOCABULARY) for labels in classes.values()):
        raise ValueError
    return Binding(
        processed_id=processed_id,
        dataset_version=doc.output.version,
        output_sha256=doc.output.sha256,
        split=pins.split,
        order=pins.order,
        eligible_sha256=str(split["eligible_sha256"]),
        sources=req.binding,
        code=pins.code,
        adapter=pins.adapter,
        permission=approval.permission,
        statistics=None,
        dtype="float32-le",
        label_order=arm["label_order"],
        features=desktop_layout(),
    )


def resolve(row: dict[str, Any]) -> tuple[Binding, Report]:
    """Recheck bytes on open and again at save, even when the browser already has a digest."""
    from signlab_contracts.features import parse_plan

    plan = parse_plan(encode(row["recipe"]))
    recipe = recipe_for(plan, row)
    with source_path(Path(os.environ["SIGNLAB_RESULTS"]), row["receipt"]).open("rb") as f:
        raw = f.read(1048577)
    if len(raw) > 1048576 or hashlib.sha256(raw).hexdigest() != row["receipt"]:
        raise ValueError
    doc = Report.model_validate_json(raw)
    pins, result = doc.pins, doc.output
    if (
        doc.job_id != row["job"]
        or doc.request.handler != "build"
        or not result
        or doc.request.model_dump() != row["request"]
        or doc.model_dump(include={"pins", "preview", "output"}) != row["summary"]
        or digest(pins.model_dump()) != row["signature"]
        or (row["plan"], row["version"], row["code"], row["size"], row["sha256"], row["split"])
        != (plan.sha256, result.version, pins.code, result.size, result.sha256, pins.split)
        or row["inputs"] != recipe.model_dump()["inputs"]
        or sorted(row["stream_ids"])
        != sorted(u.extraction_id for u in recipe.inputs if u.ordinal in pins.eligible)
    ):
        raise ValueError
    check_receipt(doc.request.receipt, UUID(doc.request.batch))
    verify_report(doc, recipe)
    return verify_order(doc, recipe, row["processed_id"]), doc


@router.get("/{rev}/model")
def workspace(rev: UUID) -> Workspace:
    data = query(jobs.call, "studio_model", rev)
    if not data:
        raise HTTPException(404, "unknown_revision")
    page = Workspace.model_validate({"history": data["history"]})
    row = data["source"]
    if not row:
        page.problem = (
            "Build a verified dataset for this revision in Prepare. A preview alone cannot be used."
        )
        return page
    page.job = UUID(row["job"])
    plans = presets()
    if row["plan"] == plans["v1"].sha256:
        page.problem = "Historical live v1 uses different centering. Its 30 × 126 shape cannot substitute for corrected v2. Rebuild with plan A."
        return page
    if row["plan"] != plans["A"].sha256:
        page.problem = "This plan has no compatible dense input. The richer study needs a separate training-only normalization and validity channel. Use plan A."
        return page
    try:
        binding, doc = resolve(row)
    except (StorageError, OSError, ValueError, TypeError, KeyError, IndexError, HTTPException):
        page.problem = "The registered input failed verification. Check the managed files, feature contract and split before continuing."
        return page
    page.binding = binding
    page.fingerprint = digest(binding.model_dump())
    page.train = doc.pins.train
    page.validation = doc.pins.validation
    return page


@router.post("/{rev}/model")
def save(rev: UUID, draft: Draft) -> Saved:
    current = workspace(rev)
    if (
        not current.binding
        or draft.job != str(current.job)
        or draft.processed_id != current.binding.processed_id
        or draft.fingerprint != current.fingerprint
    ):
        raise HTTPException(409, "incompatible_input")
    model = Configuration(
        format="studio-model/1",
        binding=current.binding,
        architecture=draft.architecture,
        training=draft.training,
    )
    settings = model.model_dump(mode="json")
    return Saved.model_validate(
        query(
            jobs.call,
            "studio_model_save",
            rev,
            current.job,
            draft.previous,
            digest(settings),
            Jsonb(settings),
        )
    )
