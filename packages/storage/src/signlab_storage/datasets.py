"""Derive portable version identities and validate reuse independently of storage."""

import json
import re
from collections.abc import Iterable, Iterator
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal

from .records import Artifact, ArtifactStore, Dataset, StorageError, check_id, check_token, digest

_PLANS = Path(__file__).resolve().parents[3] / "contracts/desktop"


@dataclass(frozen=True)
class Clip:
    landmarks_id: str
    recording_id: str | None = None
    clip_id: str | None = None
    label: str | None = None
    signer_id: str | None = None
    session_id: str | None = None


@dataclass(frozen=True)
class DatasetSpec:
    clips: tuple[Clip, ...]
    plan: Literal["v1", "v2"]
    code_sha: str
    split_sha256: str | None = None
    statistics_sha256: str | None = None


def _inputs(store: ArtifactStore, spec: DatasetSpec) -> dict[str, object]:
    if not spec.clips or spec.plan not in ("v1", "v2"):
        raise StorageError("invalid_spec")
    if not isinstance(spec.code_sha, str) or not re.fullmatch(
        "[0-9a-f]{40}([0-9a-f]{24})?", spec.code_sha
    ):
        raise StorageError("invalid_code")
    for value in (spec.split_sha256, spec.statistics_sha256):
        if value is not None:
            check_id(value)

    plan = json.loads((_PLANS / f"desktop-pos-vel-30-{spec.plan}.json").read_bytes())
    if plan["format"] != f"signlab-desktop-preprocessing/{spec.plan[1:]}":
        raise StorageError("invalid_plan")

    sources: dict[str, Artifact] = {}
    for clip in spec.clips:
        for value in (clip.clip_id, clip.label, clip.signer_id, clip.session_id):
            if value is not None:
                check_token(value)
        for key, kind in ((clip.landmarks_id, "landmarks"), (clip.recording_id, "recording")):
            if key is None and kind == "recording":
                continue
            if not isinstance(key, str):
                raise StorageError("invalid_id")
            if key not in sources:
                sources[key] = store.verify(key)
            if sources[key].kind != kind:
                raise StorageError("invalid_kind")

    return {
        "format": "signlab-dataset/1",
        "clips": [asdict(clip) for clip in spec.clips],
        "sources": [asdict(source) for source in sources.values()],
        "plan": plan,
        "plan_sha256": digest(plan),
        "code_sha": spec.code_sha,
        "split_sha256": spec.split_sha256,
        "statistics_sha256": spec.statistics_sha256,
    }


def _cached(store: ArtifactStore, inputs: dict[str, object]) -> Dataset | None:
    version = digest(inputs)
    dataset = store.manifest(version)
    if dataset is not None:
        if dataset.version != version or digest(dataset.inputs) != version:
            raise StorageError("changed")
        if store.verify(dataset.output.id) != dataset.output:
            raise StorageError("changed")
    return dataset


def lookup(store: ArtifactStore, spec: DatasetSpec) -> Dataset | None:
    """An absent version is a miss. A damaged version is an error."""
    return _cached(store, _inputs(store, spec))


def publish(store: ArtifactStore, spec: DatasetSpec, chunks: Iterable[bytes]) -> Dataset:
    """Skip generation on a verified hit. Recheck inputs before committing new output."""
    inputs = _inputs(store, spec)
    existing = _cached(store, inputs)
    if existing is not None:
        return existing

    def generate() -> Iterator[bytes]:
        yield from chunks
        if digest(_inputs(store, spec)) != digest(inputs):
            raise StorageError("changed")

    return store.commit(inputs, generate())


def link(
    store: ArtifactStore, version: str, *, experiment_id: str, model_id: str | None = None
) -> str:
    """Append a downstream reference without changing the dataset."""
    check_token(experiment_id)
    dataset = store.manifest(version)
    if dataset is None:
        raise StorageError("missing")
    store.verify(dataset.output.id)
    model = store.verify(model_id) if model_id is not None else None
    if model is not None and model.kind != "model":
        raise StorageError("invalid_kind")
    return store.save_link(
        {
            "format": "signlab-dataset-link/1",
            "version": version,
            "experiment_id": experiment_id,
            "model": asdict(model) if model is not None else None,
        }
    )
