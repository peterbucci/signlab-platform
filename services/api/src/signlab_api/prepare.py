"""Authorized plan snapshots and publication checks. No tensors or ML dependencies."""

import hashlib
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field
from signlab_contracts.features import FeaturePlan, Preview, parse_plan
from signlab_contracts.jobs import Completion, Digest, Ticket
from signlab_contracts.prepare import Input, Output, Pins, Recipe, Report, Request
from signlab_contracts.presets import presets
from signlab_storage import StorageError, jobs
from signlab_storage.files import source_path
from signlab_storage.records import digest, encode

from .jobs import Status, authorize, exchange, known, query
from .monitor import session
from .studio import check_receipt, manifest, private, sources

router = APIRouter()
browser = APIRouter(prefix="/monitor/experiments", dependencies=[Depends(session)])
worker = APIRouter(prefix="/queue", dependencies=[Depends(authorize("SIGNLAB_TOKEN"))])


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    batch: UUID
    plan: dict[str, Any]
    sample: int | None = Field(default=None, strict=True, ge=0, lt=63)
    action: Literal["preview", "build"]
    preview: UUID | None = None


class Summary(BaseModel):
    pins: Pins
    preview: Preview | None
    output: Output | None


class Entry(BaseModel):
    job: Status
    sample: int | None
    parent: UUID | None
    recipe: FeaturePlan
    digest: Digest
    summary: Summary | None
    processed_id: UUID | None
    inherited: bool
    available: bool | None = None


def available(output: Output) -> bool:
    """A successful receipt survives loss of its mounted bytes. Recheck before reuse."""
    try:
        stored = private().verify("processed-" + output.version)
        return stored.sha256 == output.sha256 and stored.size_bytes == output.size
    except (StorageError, OSError, ValueError):
        return False


@browser.get("/{rev}/prepare")
def history(rev: UUID) -> list[Entry]:
    rows = query(jobs.call, "prepare_list", rev)
    entries = [Entry.model_validate_json(encode(row)) for row in (rows or {})["items"]]
    # Only the newest processed dataset is offered as a handoff. Bound disk work on refresh.
    for entry in entries:
        if entry.processed_id and entry.summary and entry.summary.output:
            entry.available = available(entry.summary.output)
            break
    return entries


def recipe_for(plan: FeaturePlan, batch: dict[str, Any]) -> Recipe:
    units = [
        Input(
            ordinal=u["ordinal"],
            stream=u["stream"],
            version=u["version"],
            extraction_id=u["extraction_id"],
        )
        for u in batch["units"]
        if u["stream"] in plan.streams
    ]
    return Recipe(plan=plan, inputs=units)


@browser.post("/{rev}/prepare", status_code=202)
def submit(rev: UUID, body: Selection, idempotency_key: Annotated[UUID, Header()]) -> Status:
    try:
        plan = parse_plan(encode(body.plan))
    except (TypeError, ValueError):
        raise HTTPException(422, "invalid_plan") from None
    match = next(
        ((s, b) for s in sources() for b in s["batches"] if b["job"] == str(body.batch)), None
    )
    if not match:
        raise HTTPException(409, "unknown_batch")
    source, batch = match
    offer = manifest(source["digest"])
    if (
        not offer.development
        or (body.action == "preview" and body.preview is not None)
        or (body.sample is None) != (body.action == "build" and body.preview is None)
        or (body.sample is not None and body.sample >= len(offer.clips))
        or not set(plan.streams) <= set(batch["streams"])
        or (offer.route == "raw" and plan not in (presets()["A"], presets()["v1"]))
    ):
        raise HTTPException(409, "incompatible_or_unauthorized")
    check_receipt(batch["receipt"], body.batch)
    recipe = recipe_for(plan, batch)
    if any(not u["detected"] for u in batch["units"] if u["stream"] in plan.streams):
        raise HTTPException(409, "empty_stream")
    refs = recipe.model_dump()["inputs"]
    request = Request(
        format="studio-prepare/1",
        stage="preprocessing",
        handler=body.action,
        batch=str(body.batch),
        receipt=batch["receipt"],
        manifest_id=source["digest"],
        binding=digest(refs),
        plan_sha256=plan.sha256,
        sample=body.sample,
        total=len(offer.clips),
        expected=None,
        preview=str(body.preview) if body.preview else None,
    )
    return known(
        query(
            jobs.call,
            "prepare_submit",
            rev,
            "prepare-" + str(idempotency_key),
            Jsonb(request.model_dump()),
            Jsonb(plan.model_dump()),
            Jsonb(refs),
        )
    )


@worker.post("/{job_id}/recipe")
def recipe(job_id: UUID, ticket: Ticket) -> Recipe:
    row = query(jobs.call, "prepare_recipe", job_id, UUID(ticket.token))
    if not row:
        raise HTTPException(409, "lease_lost")
    return Recipe.model_validate_json(encode(row))


def verify_report(report: Report, data: Recipe) -> None:
    req, pins, plan = report.request, report.pins, data.plan
    offer = manifest(req.manifest_id)
    if (
        not offer.development
        or req.plan_sha256 != plan.sha256
        or req.binding != digest(data.model_dump()["inputs"])
    ):
        raise ValueError
    approved = offer.development
    store = private()
    split = store.read_link(pins.split)
    order = store.read_link(pins.order)
    contract = order["contract"]
    arm = order["manifest"]
    if not isinstance(contract, dict) or not isinstance(arm, dict):
        raise TypeError
    members = split["members"]
    if (
        not isinstance(members, list)
        or len(members) != req.total
        or req.total != len(offer.clips)
        or split["source_sha256"] != req.manifest_id
        or split["normalization"] != "per-clip"
        or order["binding"] != req.binding
        or contract["plan_sha256"] != plan.sha256
        or contract["channels"] != list(plan.channels)
        or contract["shape"] != list(plan.shape)
        or contract["requires_mask"] != pins.masked
        or arm["dataset_id"] != req.manifest_id
        or digest(arm["samples"]) != split["eligible_sha256"]
        or pins.eligible != [i for i, m in enumerate(members) if m["exclusion"] is None]
        or [m["partition"] for m in members] != approved.partitions
        or pins.train != sum(approved.partitions[i] == "train" for i in pins.eligible)
        or pins.train + pins.validation != len(pins.eligible)
        or (req.sample is None) != req.direct_build
        or (req.sample is not None and req.sample not in pins.eligible)
    ):
        raise ValueError
    size = (
        len(pins.eligible)
        * 30
        * (plan.shape[1] * (5 if pins.masked else 4) + (8 if pins.masked else 0))
    )
    if req.handler == "preview":
        view = report.preview
        if (
            not view
            or report.output
            or view.shape != plan.shape
            or view.channels != plan.channels
            or view.plan_sha256 != plan.sha256
            or view.streams != plan.streams
            or view.excluded
            or view.estimated_bytes != size
            or not 0 < view.valid <= view.total
            or not view.stages
            or any(not 0 < s.valid <= s.total for s in view.stages)
        ):
            raise ValueError
        return
    output = report.output
    if (
        not output
        or report.preview
        or output.size != size
        or req.expected != (None if req.direct_build else digest(pins.model_dump()))
    ):
        raise ValueError
    entry = store.manifest(output.version)
    if not entry or entry.output.id != "processed-" + output.version:
        raise ValueError
    verified = store.verify(entry.output.id)
    spec = entry.inputs
    if (
        verified.size_bytes != size
        or verified.sha256 != output.sha256
        or spec["format"] != "signlab-feature-batch/1"
        or spec["code_sha256"] != pins.code
        or spec["plan_sha256"] != plan.sha256
        or spec["split_sha256"] != pins.split
        or spec["statistics_sha256"] is not None
    ):
        raise ValueError
    raw_ids = order["raw_ids"]
    pairs = order["stream_ids"]
    if (
        not isinstance(raw_ids, list)
        or not isinstance(pairs, list)
        or len(raw_ids) != len(pins.eligible)
    ):
        raise ValueError
    sources_used = spec["sources"]
    expected = [key for i, raw in enumerate(raw_ids) for key in [raw, *(pairs[i] if pairs else [])]]
    if not isinstance(sources_used, list) or [s["id"] for s in sources_used] != expected:
        raise ValueError
    refs: dict[tuple[int, str], Input] = {(u.ordinal, u.stream): u for u in data.inputs}
    for pos, i in enumerate(pins.eligible):
        for key, kind in zip(
            [raw_ids[pos], *(pairs[pos] if pairs else [])],
            ["hands", *(plan.streams if offer.route == "video" else ())],
            strict=True,
        ):
            link = store.read_link(key)
            if (
                link["input"] != refs[i, kind].model_dump()
                or link["permission"] != approved.permission
                or link["adapter"] != pins.adapter
            ):
                raise ValueError


@worker.post("/{job_id}/features")
def publish(job_id: UUID, ticket: Completion) -> Status:
    proof = exchange(job_id, ticket, "inspect", ticket.sha256)
    if proof.get("status") == "succeeded":
        return known(proof)
    data = recipe(job_id, ticket)
    try:
        import os
        from pathlib import Path

        with source_path(Path(os.environ["SIGNLAB_RESULTS"]), ticket.sha256).open("rb") as f:
            raw = f.read(1048577)
        if len(raw) > 1048576 or hashlib.sha256(raw).hexdigest() != ticket.sha256:
            raise ValueError
        doc = Report.model_validate_json(raw)
        if (
            str(job_id) != doc.job_id
            or doc.attempt_id != proof["attempt_id"]
            or doc.request.model_dump() != proof["request"]
        ):
            raise ValueError
        check_receipt(doc.request.receipt, UUID(doc.request.batch))
        verify_report(doc, data)
    except (ValueError, TypeError, StorageError, OSError, KeyError, IndexError):
        raise HTTPException(422, "invalid_feature_publication") from None
    row = query(
        jobs.call,
        "prepare_finish",
        job_id,
        UUID(ticket.token),
        ticket.sha256,
        len(raw),
        Jsonb(doc.model_dump()),
        digest(doc.pins.model_dump()),
    )
    if not row:
        raise HTTPException(409, "lease_lost")
    return known(row)


router.include_router(browser)
router.include_router(worker)
