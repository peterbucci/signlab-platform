"""Resolve published #23 streams into the existing #102 projection and feature cache."""

import hashlib
import os
from collections.abc import Callable
from dataclasses import replace
from io import BytesIO
from pathlib import Path

import numpy as np
from signlab_contracts.features import Preview
from signlab_contracts.intake import Offer, Published, Unit
from signlab_contracts.prepare import Input, Output, Pins, PrepareClaim, Recipe, Report
from signlab_storage import Artifact, LocalStore
from signlab_storage.files import source_path
from signlab_storage.records import digest

from .extraction.streams import Stream
from .extraction.views import primary_hand
from .features import batch, preview
from .features.compatibility import for_plan, require_desktop
from .training import inputs, splits

Progress = Callable[[int, int], None]


class ProjectionStore(LocalStore):
    """Training-authorized read views. Never upgrade the permission on a source artifact."""

    def __init__(self, base: Path, permission: str, origin: str):
        super().__init__(base / "managed")
        self.approval = permission
        self.origin = origin
        self.views: dict[str, tuple[str, bool, Artifact]] = {}

    def bind(self, item: Input, hand: str, sha: str, project: bool = False) -> str:
        stored = "processed-" + item.version
        if super().verify(stored).sha256 != sha:
            raise ValueError("changed_stream")
        # Private links pin immutable catalog identities, never paths or participant names.
        key = self.save_link(
            {
                "input": item.model_dump(),
                "sha256": sha,
                "hand": hand,
                "projection": project,
                "permission": self.approval,
                "adapter": adapter_digest(),
            }
        )
        record = super().verify(stored)
        if project:
            data = self.project(stored)
            record = replace(record, sha256=hashlib.sha256(data).hexdigest(), size_bytes=len(data))
        self.views[key] = (
            stored,
            project,
            replace(
                record,
                id=key,
                kind="landmarks",
                origin=self.origin,
                extraction_version=hand,
                permission_id=self.approval,
                permitted_uses=("training",),
            ),
        )
        return key

    def project(self, stored: str) -> bytes:
        data = BytesIO()
        np.save(data, primary_hand(Stream.from_bytes(super().read(stored))), allow_pickle=False)
        return data.getvalue()

    def verify(self, artifact_id: str) -> Artifact:
        if artifact_id not in self.views:
            return super().verify(artifact_id)
        stored, _, record = self.views[artifact_id]
        if super().verify(stored).sha256 != self.read_link(artifact_id)["sha256"]:
            raise ValueError("changed_stream")
        return record

    def read(self, artifact_id: str) -> bytes:
        if artifact_id not in self.views:
            return super().read(artifact_id)
        record = self.verify(artifact_id)
        stored, project, _ = self.views[artifact_id]
        raw = self.project(stored) if project else super().read(stored)
        if hashlib.sha256(raw).hexdigest() != record.sha256:
            raise ValueError("changed_projection")
        return raw


def adapter_digest() -> str:
    return digest(
        [
            hashlib.sha256(Path(name).read_bytes()).hexdigest()
            for name in (__file__, splits.__file__)
        ]
    )


def execute(job: PrepareClaim, recipe: Recipe, report: Progress) -> bytes:
    base = Path(os.environ["SIGNLAB_RESULTS"])
    req, plan = job.request, recipe.plan
    store0 = LocalStore(base / "managed")
    offer = Offer.model_validate(store0.read_link(req.manifest_id))
    review = offer.development
    if (
        not review
        or req.total != len(offer.clips)
        or (req.sample is None) != req.direct_build
        or (req.sample is not None and req.sample >= req.total)
    ):
        raise ValueError("missing_approval")
    if (
        digest([row.model_dump() for row in recipe.inputs]) != req.binding
        or plan.sha256 != req.plan_sha256
    ):
        raise ValueError("changed_recipe")
    with source_path(base, req.receipt).open("rb") as f:
        data = f.read(131073)
    if len(data) > 131072 or hashlib.sha256(data).hexdigest() != req.receipt:
        raise ValueError("changed_receipt")
    batch_doc = Published.model_validate_json(data)
    if (
        batch_doc.job_id != req.batch
        or batch_doc.request.manifest_id != req.manifest_id
        or batch_doc.request.handler != offer.route
        or not set(plan.streams) <= set(batch_doc.request.streams)
    ):
        raise ValueError("wrong_batch")
    rich = offer.route == "video"
    if not rich:
        require_desktop(plan, "v1" if plan.groups[0].kind == "desktop-v1" else "v2")
    preview.verify_plan(plan)
    store = ProjectionStore(base, review.permission, offer.origin)
    mapping: dict[tuple[int, str], Input] = {(u.ordinal, u.stream): u for u in recipe.inputs}
    units: dict[tuple[int, str], Unit] = {(u.ordinal, u.stream): u for u in batch_doc.units}
    samples = []
    eligible = []
    raw_ids = []
    pairs = []
    seen = set()
    for i, clip in enumerate(offer.clips):
        if not clip.signer or not clip.session:
            raise ValueError("missing_groups")
        hand = units[i, "hands"]
        keys = []
        for kind in plan.streams:
            unit, ref = units[i, kind], mapping[i, kind]
            if (
                unit.version != ref.version
                or unit.source != clip.id
                or not unit.detected
                or unit.frames != hand.frames
            ):
                raise ValueError("missing_observations")
            keys.append(store.bind(ref, hand.version, unit.sha256))
        raw = store.bind(mapping[i, "hands"], hand.version, hand.sha256, True) if rich else keys[0]
        art = store.verify(raw)
        xyz = inputs._observations(store.read(raw), art.sha256)
        fingerprint = inputs.fingerprint(xyz)
        if fingerprint in seen or (np.linalg.norm(xyz[:, 9] - xyz[:, 0], axis=1) < 1e-6).any():
            raise ValueError("duplicate_or_degenerate")
        seen.add(fingerprint)
        samples.append(
            inputs.Sample(
                artifact_id=hand.version,
                sha256=art.sha256,
                label=clip.label,
                partition=review.partitions[i],
                signer_id=clip.signer,
                session_id=clip.session,
                recording_id=clip.id,
            )
        )
        if len(xyz) >= 10:
            eligible.append(i)
            raw_ids.append(raw)
            if rich:
                pairs.append(tuple(keys))
    full = inputs.Manifest(
        format="signlab-desktop-training/1",
        dataset_id=req.manifest_id,
        split_id="reviewed-development",
        purpose="development",
        plan=plan.sha256,
        label_order=inputs.LABELS,
        samples=tuple(samples),
    )
    inputs._check_split(full)
    selected = inputs.Manifest.model_validate(
        {**full.model_dump(), "samples": tuple(samples[i] for i in eligible)}
    )
    inputs._check_split(selected)
    split = splits.freeze(
        full,
        selected,
        source_sha256=req.manifest_id,
        origins={s.artifact_id: offer.origin for s in samples},
        reserved=(),
    )
    if store.save_link(split.model_dump(mode="json")) != split.sha256:
        raise ValueError("split_mismatch")
    projection = batch.Projection(selected, split, tuple(raw_ids), tuple(pairs))
    contract = for_plan(plan)
    order = store.save_link(
        {
            "format": "studio-projection/1",
            "binding": req.binding,
            "manifest": selected.model_dump(mode="json"),
            "raw_ids": raw_ids,
            "stream_ids": pairs,
            "contract": contract.model_dump(mode="json"),
        }
    )
    pins = Pins(
        split=split.sha256,
        code=batch._code_digest(rich),
        adapter=adapter_digest(),
        order=order,
        eligible=eligible,
        train=sum(s.partition == "train" for s in selected.samples),
        validation=sum(s.partition == "validation" for s in selected.samples),
        masked=contract.requires_mask,
    )
    sample: Preview | None = None
    output = None
    # Direct builds run the same per-clip checks before writing or reusing a batch.
    # Only an explicit preview selects a sample and reports progress for this pass.
    if req.handler == "preview" or req.direct_build:
        for i in range(req.total):
            if i in eligible:
                pos = eligible.index(i)
                if rich:
                    pair = pairs[pos]
                    result = preview.preview_streams(
                        store,
                        plan,
                        pair[0],
                        pair[1] if len(pair) == 2 else None,
                        count=len(eligible),
                    )
                    if not result.valid or any(stage.valid == 0 for stage in result.stages):
                        raise ValueError("missing_required_group")
                else:
                    result = preview.preview_raw(store, plan, raw_ids[pos], count=len(eligible))
                if not contract.requires_mask and result.valid != result.total:
                    raise ValueError("missing_dense_input")
                if i == req.sample:
                    sample = result
            if req.handler == "preview":
                report(i + 1, req.total)
        if req.handler == "preview" and sample is None:
            raise ValueError("excluded_sample")
    if req.handler == "build":
        if req.expected != (None if req.direct_build else digest(pins.model_dump())):
            raise ValueError("preview_changed")
        result_batch = batch.build(
            store, plan, projection, progress=lambda done, total: report(done, req.total)
        )
        dataset = result_batch.dataset
        rows = batch.read_batch(store, plan, projection, version=dataset.version, expected=contract)
        if len(rows) != len(eligible):
            raise ValueError("incomplete_features")
        report(req.total, req.total)
        output = Output(
            version=dataset.version,
            sha256=dataset.output.sha256,
            size=dataset.output.size_bytes,
            cache_hit=result_batch.cache_hit,
        )
    return (
        Report(
            format="studio-features/1",
            job_id=job.job_id,
            attempt_id=job.attempt_id,
            request=req,
            pins=pins,
            preview=sample,
            output=output,
        )
        .model_dump_json()
        .encode()
    )
