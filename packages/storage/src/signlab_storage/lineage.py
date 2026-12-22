"""Index immutable, path-free provider metadata and append availability transitions."""

import json
import re
from dataclasses import asdict
from pathlib import Path
from typing import Any

from psycopg.types.json import Jsonb

from .catalog import Database, ensure, identity
from .datasets import Clip
from .records import Artifact, StorageError, check_id, check_token, digest

PLANS = Path(__file__).resolve().parents[3] / "contracts/desktop"


def observe(db: Database, item: Artifact, state: str) -> None:
    check_id(item.sha256)
    if item.kind != "processed":
        check_id(item.id)
    if item.size_bytes < 0 or state not in {"verified", "missing", "incompatible"}:
        raise StorageError("invalid_artifact")
    fields = asdict(item)
    if item.permitted_uses is not None:
        fields["permitted_uses"] = list(item.permitted_uses)
    ensure(db, "artifact", **fields)
    db.execute("SELECT id FROM artifact WHERE id=%s FOR UPDATE", (item.id,))
    previous = db.execute("SELECT state FROM artifact_summary WHERE id=%s", (item.id,)).fetchone()
    if previous != (state,):
        db.execute(
            "INSERT INTO artifact_check (artifact_id,state) VALUES (%s,%s)", (item.id, state)
        )


def index_version(db: Database, evidence: dict[str, Any]) -> None:
    inputs = evidence["inputs"]
    version = evidence["version"]
    check_id(version)
    output = Artifact(**evidence["output"])
    if (
        version != digest(inputs)
        or inputs["format"] != "signlab-dataset/1"
        or output.id != f"processed-{version}"
        or output.kind != "processed"
        or not re.fullmatch("[0-9a-f]{40}([0-9a-f]{24})?", inputs["code_sha"])
    ):
        raise StorageError("incompatible_manifest")
    plan = inputs["plan"]
    if digest(plan) != inputs["plan_sha256"] or not any(
        plan == json.loads((PLANS / f"desktop-pos-vel-30-{name}.json").read_bytes())
        for name in ("v1", "v2")
    ):
        raise StorageError("incompatible_plan")
    for key in ("split_sha256", "statistics_sha256"):
        if inputs[key] is not None:
            check_id(inputs[key])
    clips = [Clip(**row) for row in inputs["clips"]]
    items = [Artifact(**row) for row in inputs["sources"]]
    sources = {item.id: item for item in items}
    expected = {
        item for c in clips for item in (c.recording_id, c.landmarks_id) if item is not None
    }
    if not clips or expected != set(sources) or len(items) != len(expected):
        raise StorageError("invalid_sources")

    # A different recipe or fitted split can reuse exactly the same ordered source snapshot.
    source_hash = digest(inputs["clips"])
    dataset = identity("dataset", source_hash)
    source = identity("source", source_hash)
    processed = identity("processed", version)
    split = inputs["split_sha256"]
    split_id = identity("split", source_hash + split) if split else None
    with db.transaction():
        for item in [*items, output]:
            observe(db, item, evidence["states"][item.id])
        ensure(
            db,
            "dataset",
            id=dataset,
            display_name=f"Source {source_hash[:12]}",
            origin="storage-v1",
        )
        ensure(db, "dataset_version", id=source, dataset_id=dataset, manifest_sha256=source_hash)
        ensure(db, "feature_plan", sha256=digest(plan), recipe=Jsonb(plan))
        if split_id:
            ensure(db, "grouped_split", id=split_id, version_id=source, sha256=split)
        ensure(
            db,
            "preprocessing",
            id=processed,
            version_id=source,
            manifest_sha256=version,
            plan_sha256=digest(plan),
            statistics_sha256=inputs["statistics_sha256"],
            split_id=split_id,
            code_revision=inputs["code_sha"],
            output_id=output.id,
        )

        for ordinal, clip in enumerate(clips):
            for token in (clip.clip_id, clip.signer_id, clip.session_id, clip.label):
                if token is not None:
                    check_token(token)
            session = None
            if clip.session_id is not None or clip.signer_id is not None:
                # An unknown session must never pool every clip by the same signer.
                missing = (
                    (clip.recording_id or clip.landmarks_id) if clip.session_id is None else None
                )
                session = identity("capture", digest([clip.signer_id, clip.session_id, missing]))
                ensure(
                    db,
                    "capture_session",
                    id=session,
                    signer_key=clip.signer_id,
                    session_key=clip.session_id,
                )
            if clip.recording_id:
                if sources[clip.recording_id].kind != "recording":
                    raise StorageError("invalid_kind")
                ensure(db, "recording", id=clip.recording_id, session_id=session)
            clip_id = identity("clip", f"{source}/{ordinal}")
            ensure(
                db,
                "clip",
                id=clip_id,
                version_id=source,
                ordinal=ordinal,
                source_key=clip.clip_id,
                recording_id=clip.recording_id,
                session_id=session,
                label=clip.label,
            )
            raw = sources[clip.landmarks_id]
            if raw.kind != "landmarks":
                raise StorageError("invalid_kind")
            extraction = identity("extraction", f"{clip_id}/{raw.id}")
            ensure(
                db,
                "extraction",
                id=extraction,
                clip_id=clip_id,
                artifact_id=raw.id,
                extractor_version=raw.extraction_version,
                quality=raw.quality,
            )
            ensure(db, "preprocessing_input", preprocessing_id=processed, extraction_id=extraction)
