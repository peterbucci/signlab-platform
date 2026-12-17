"""Materialize an ordered development split once, independently of the classifier."""

import hashlib
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray
from signlab_contracts import features
from signlab_contracts.features import FeaturePlan
from signlab_storage import ArtifactStore, Dataset
from signlab_storage.feature_cache import FeatureSpec, lookup, publish, verify_landmarks

from signlab_worker import desktop_preprocessing
from signlab_worker.desktop_preprocessing import DesktopVersion, preprocess_desktop
from signlab_worker.extraction import streams, views
from signlab_worker.training import inputs
from signlab_worker.training.inputs import LABELS, Manifest, Partition, Prepared
from signlab_worker.training.splits import SplitReceipt, digest_json

from . import compatibility, desktop, preview, signals
from .compatibility import InputContract, for_plan, require_compatible, require_desktop
from .preview import read_streams, verify_plan


@dataclass(frozen=True)
class Projection:
    manifest: Manifest
    receipt: SplitReceipt
    raw_ids: tuple[str, ...]
    # Optional separately authorized #75 inputs in the plan's stream order.
    stream_ids: tuple[tuple[str, ...], ...] = ()


@dataclass(frozen=True)
class Batch:
    dataset: Dataset
    cache_hit: bool


def _code_digest(rich: bool) -> str:
    files = [
        __file__,
        features.__file__,
        inputs.__file__,
        desktop_preprocessing.__file__,
        desktop.__file__,
        preview.__file__,
        compatibility.__file__,
    ]
    if rich:
        files.extend([signals.__file__, streams.__file__, views.__file__])
    return digest_json(
        [np.__version__, *[hashlib.sha256(Path(f).read_bytes()).hexdigest() for f in files]]
    )


def _version(plan: FeaturePlan) -> DesktopVersion:
    version: DesktopVersion = "v1" if plan.groups[0].kind == "desktop-v1" else "v2"
    require_desktop(plan, version)
    return version


def _spec(store: ArtifactStore, plan: FeaturePlan, source: Projection) -> FeatureSpec:
    manifest, receipt = source.manifest, source.receipt
    receipt.require_arm(manifest)
    inputs._check_split(manifest)
    members = [m for m in receipt.members if m.exclusion is None]
    if not source.stream_ids:
        _version(plan)
    elif len(source.stream_ids) != len(manifest.samples):
        raise ValueError("Incomplete stream mapping")
    verify_plan(plan)
    ids: list[str] = []
    for i, (sample, member, key) in enumerate(
        zip(manifest.samples, members, source.raw_ids, strict=True)
    ):
        if (member.clip, member.recording, member.partition) != (
            digest_json(["clip", sample.artifact_id]),
            digest_json(["recording", sample.recording_id]),
            sample.partition,
        ):
            raise ValueError("Changed split assignment")
        raw = verify_landmarks(store, key)
        if raw.sha256 != sample.sha256 or raw.origin != member.origin:
            raise ValueError("Changed raw projection")
        ids.append(key)
        if source.stream_ids:
            pair = source.stream_ids[i]
            if len(pair) != len(plan.streams):
                raise ValueError("Expected one registration per required stream")
            for stream_id in pair:
                stream = verify_landmarks(store, stream_id)
                if (
                    stream.extraction_version != sample.artifact_id
                    or stream.origin != member.origin
                ):
                    raise ValueError("Unrelated landmark stream")
                ids.append(stream_id)
    return FeatureSpec(
        sources=tuple(ids),
        plan_sha256=plan.sha256,
        split_sha256=receipt.sha256,
        code_sha256=_code_digest(bool(source.stream_ids)),
        identity_sha256=digest_json(
            ["streams" if source.stream_ids else "projection", plan.streams]
        ),
    )


def _layout(contract: InputContract) -> np.dtype[Any]:
    if contract.requires_mask:
        return np.dtype(
            [
                ("values", "<f4", contract.shape),
                ("valid", "?", contract.shape),
                ("time_us", "<i8", (contract.shape[0],)),
            ]
        )
    return np.dtype([("values", "<f4", contract.shape)])


def build(
    store: ArtifactStore,
    plan: FeaturePlan,
    source: Projection,
    *,
    check_cancelled: Callable[[], None] = lambda: None,
    progress: Callable[[int, int], None] = lambda done, total: None,
) -> Batch:
    """No late exclusions or reordering. An interrupted generator leaves no version."""
    check_cancelled()
    spec = _spec(store, plan, source)
    contract = for_plan(plan)
    layout = _layout(contract)
    version = None if source.stream_ids else _version(plan)
    total = len(source.raw_ids)
    hit = True

    def chunks() -> Iterator[bytes]:
        nonlocal hit
        hit = False
        seen: set[bytes] = set()
        for i, (sample, key) in enumerate(
            zip(source.manifest.samples, source.raw_ids, strict=True)
        ):
            check_cancelled()
            raw = inputs._observations(store.read(key), sample.sha256)
            fingerprint = inputs.fingerprint(raw)
            if fingerprint in seen:
                raise ValueError("Duplicate observations")
            seen.add(fingerprint)
            record = np.empty(1, dtype=layout)
            if version is not None:
                record["values"][0] = preprocess_desktop(raw, version=version)
            else:
                pair = source.stream_ids[i]
                hands, pose = read_streams(
                    store, plan, pair[0], pair[1] if len(pair) == 2 else None, expected_raw=raw
                )
                result = signals.transform(plan, hands, pose)
                record["values"][0] = result.values
                if contract.requires_mask:
                    record["valid"][0] = result.valid
                    record["time_us"][0] = result.time_us
            yield record.tobytes()
            progress(i + 1, total)
        check_cancelled()

    dataset = publish(store, spec, chunks())
    return Batch(dataset, hit)


def read_batch(
    store: ArtifactStore,
    plan: FeaturePlan,
    source: Projection,
    *,
    version: str,
    expected: InputContract,
) -> NDArray[np.void]:
    """Check the consuming model, input permissions and immutable bytes before reuse."""
    require_compatible(plan, expected)
    dataset = lookup(store, _spec(store, plan, source))
    layout = _layout(expected)
    size = len(source.raw_ids) * layout.itemsize
    if dataset is None or dataset.version != version or dataset.output.size_bytes != size:
        raise ValueError("Expected feature dataset unavailable")
    rows = np.frombuffer(store.read(dataset.output.id), dtype=layout)
    values = rows["values"]
    if expected.requires_mask:
        if (
            np.isinf(values).any()
            or not np.array_equal(rows["valid"], np.isfinite(values))
            or np.any(np.diff(rows["time_us"], axis=1) <= 0)
        ):
            raise ValueError("Invalid feature mask or clock")
    elif not np.isfinite(values).all():
        raise ValueError("Invalid desktop features")
    return rows


def prepare_desktop(
    store: ArtifactStore,
    plan: FeaturePlan,
    source: Projection,
    *,
    version: str,
    desktop_version: DesktopVersion,
) -> Prepared:
    """Provide the existing trainer input type for #98 and #99 without model-specific caching."""
    require_desktop(plan, desktop_version)
    rows = read_batch(store, plan, source, version=version, expected=for_plan(plan))
    samples = source.manifest.samples

    def subset(partition: Partition) -> inputs.Examples:
        indices = [i for i, s in enumerate(samples) if s.partition == partition]
        return rows["values"][indices], np.array(
            [LABELS.index(samples[i].label) for i in indices], dtype=np.int64
        )

    return Prepared(source.manifest.dataset_id, subset("train"), subset("validation"))
