"""Cache ordered feature batches independently of classifiers and training runs."""

from collections.abc import Iterable, Iterator
from dataclasses import asdict, dataclass

from .datasets import _cached
from .records import Artifact, ArtifactStore, Dataset, StorageError, check_id, digest

_UNKNOWN = {"unknown", "unassigned", "missing", "none", "null"}
_EXCLUDED = {"flagged", "quarantine", "quarantined", "rejected"}


@dataclass(frozen=True)
class FeatureSpec:
    """The worker supplies the approved raw source order and exact transform dependencies."""

    sources: tuple[str, ...]
    plan_sha256: str
    code_sha256: str
    split_sha256: str | None = None
    statistics_sha256: str | None = None
    identity_sha256: str | None = None


def verify_landmarks(store: ArtifactStore, key: str) -> Artifact:
    """Accept registered landmarks with a separate training permission, even for previews."""
    check_id(key)
    artifact = store.verify(key)
    if artifact.id != key:
        raise StorageError("changed")
    if artifact.kind != "landmarks":
        raise StorageError("invalid_kind")
    if (
        artifact.origin not in {"licensed", "participant", "synthetic"}
        or not artifact.permission_id
        or artifact.permission_id.casefold() in _UNKNOWN
        or "training" not in (artifact.permitted_uses or ())
        or (artifact.quality or "").casefold() in _EXCLUDED
    ):
        raise StorageError("unauthorized")
    return artifact


def _inputs(store: ArtifactStore, spec: FeatureSpec) -> dict[str, object]:
    if not isinstance(spec.sources, tuple) or not spec.sources:
        raise StorageError("invalid_spec")
    check_id(spec.plan_sha256)
    check_id(spec.code_sha256)
    if spec.split_sha256 is not None:
        check_id(spec.split_sha256)
    if spec.identity_sha256 is not None:
        check_id(spec.identity_sha256)
    if spec.statistics_sha256 is not None:
        check_id(spec.statistics_sha256)
        if spec.split_sha256 is None:
            raise StorageError("missing_split")
    for key in spec.sources:
        check_id(key)
    if len(set(spec.sources)) != len(spec.sources):
        raise StorageError("duplicate_source")

    return {
        "format": "signlab-feature-batch/1",
        "sources": [asdict(verify_landmarks(store, key)) for key in spec.sources],
        "plan_sha256": spec.plan_sha256,
        "code_sha256": spec.code_sha256,
        "split_sha256": spec.split_sha256,
        "statistics_sha256": spec.statistics_sha256,
        "identity_sha256": spec.identity_sha256,
    }


def lookup(store: ArtifactStore, spec: FeatureSpec) -> Dataset | None:
    """Recheck authorization, source bytes, the manifest and output on every hit."""
    return _cached(store, _inputs(store, spec))


def publish(store: ArtifactStore, spec: FeatureSpec, chunks: Iterable[bytes]) -> Dataset:
    """Consume lazy output only on a cache miss and check the source snapshot before commit."""
    inputs = _inputs(store, spec)
    existing = _cached(store, inputs)
    if existing is not None:
        return existing

    def generate() -> Iterator[bytes]:
        yield from chunks
        if digest(_inputs(store, spec)) != digest(inputs):
            raise StorageError("changed")

    return store.commit(inputs, generate())
