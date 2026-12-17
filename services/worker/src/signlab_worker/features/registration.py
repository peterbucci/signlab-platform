"""Register the eligible hand projections from one reviewed development split."""

import hashlib
from pathlib import Path

from signlab_storage import LocalStore, Source, StorageError
from signlab_storage.feature_cache import verify_landmarks

from signlab_worker.training.eligibility import Development, audit, read_bounded
from signlab_worker.training.inputs import Manifest
from signlab_worker.training.splits import SplitReceipt


def register_projection(
    store: LocalStore, *, source: Path, split: str, receipt: SplitReceipt
) -> tuple[Manifest, tuple[str, ...]]:
    """Pin the exact approved bytes and training permission for each eligible sample."""
    reviewed = audit(source, split=split, expected=receipt, require_receipt=True)
    # The training arm drops permission metadata. Recover it only from the same review.
    raw = read_bounded(source, 8_000_000)
    if hashlib.sha256(raw).hexdigest() != receipt.source_sha256:
        raise StorageError("changed")
    permissions: dict[str, tuple[str, str]]
    if reviewed.mode == "development":
        permissions = {
            row.artifact_id: (row.origin, row.permission_id)
            for row in Development.model_validate_json(raw).samples
        }
    else:
        permissions = {row.artifact_id: ("synthetic", "generated") for row in reviewed.v2.samples}

    sources: list[Source] = []
    pins: dict[str, str] = {}
    for sample in reviewed.v2.samples:
        origin, permission = permissions[sample.artifact_id]
        name = f"{sample.artifact_id}.npy"
        pins[name] = sample.sha256
        sources.append(
            Source(
                name,
                "landmarks",
                origin=origin,
                permission_id=permission,
                permitted_uses=("training",),
            )
        )

    # LocalStore.approve rejects overlapping roots in either direction.
    alias = f"projection-{receipt.source_sha256}"
    store.approve(alias, source.parent)
    rows = store.register(alias, sources, expected_sha256=pins)
    keys = []
    for entry, expected in zip(rows, sources, strict=True):
        artifact = verify_landmarks(store, entry.artifact.id)
        if (
            artifact.sha256 != pins[expected.relative_path]
            or artifact.origin != expected.origin
            or artifact.permission_id != expected.permission_id
            or artifact.permitted_uses != expected.permitted_uses
        ):
            raise StorageError("changed")
        keys.append(artifact.id)
    return reviewed.v2, tuple(keys)
