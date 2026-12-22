"""Read #63 evidence on the operator's host. No source path crosses this boundary."""

from dataclasses import asdict
from typing import Any

from .records import Artifact, ArtifactStore, StorageError, check_id


def inspect_version(store: ArtifactStore, version: str) -> dict[str, Any]:
    check_id(version)
    dataset = store.manifest(version)
    if dataset is None:
        raise StorageError("missing_manifest")
    rows = dataset.inputs["sources"]
    if not isinstance(rows, list):
        raise StorageError("invalid_sources")
    sources = [Artifact(**row) for row in rows]
    states = {}
    for item in [*sources, dataset.output]:
        try:
            observed = store.verify(item.id)
        except StorageError as error:
            if error.code not in ("missing", "changed"):
                raise
            states[item.id] = "missing" if error.code == "missing" else "incompatible"
        else:
            if observed != item:
                raise StorageError("inconsistent_metadata")
            states[item.id] = "verified"
    return {**asdict(dataset), "states": states}
