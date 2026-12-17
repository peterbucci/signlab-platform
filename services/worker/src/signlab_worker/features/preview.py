"""Read one authorized example and return counts only. Never publish preview tensors."""

from math import prod

import numpy as np
from numpy.typing import NDArray
from signlab_contracts.features import FeaturePlan, Preview, Stage
from signlab_storage import ArtifactStore
from signlab_storage.feature_cache import verify_landmarks

from signlab_worker.desktop_preprocessing import DesktopVersion, FloatArray
from signlab_worker.extraction.streams import Stream
from signlab_worker.extraction.views import primary_hand
from signlab_worker.training.inputs import _observations

from . import signals
from .compatibility import for_plan, require_desktop
from .desktop import desktop_preview, verify_desktop

_DESKTOP: dict[str, DesktopVersion] = {"desktop-v1": "v1", "desktop-v2": "v2"}


def verify_plan(plan: FeaturePlan) -> None:
    """Run each requested desktop parity check once, before processing any example."""
    for kind, version in _DESKTOP.items():
        if any(group.kind == kind for group in plan.groups):
            verify_desktop(version)


def read_streams(
    store: ArtifactStore,
    plan: FeaturePlan,
    hands_id: str,
    pose_id: str | None = None,
    *,
    expected_raw: FloatArray | None = None,
) -> tuple[Stream, Stream | None]:
    """Verify permission for the whole clip before decoding any of its streams."""
    if ("pose" in plan.streams) != (pose_id is not None):
        raise ValueError("Pose stream selection does not match the plan")
    hands = verify_landmarks(store, hands_id)
    if pose_id is not None:
        pose = verify_landmarks(store, pose_id)
        # Registration pins the same #75 extraction manifest on both tasks.
        if (
            hands_id == pose_id
            or not hands.extraction_version
            or hands.extraction_version != pose.extraction_version
            or hands.origin != pose.origin
        ):
            raise ValueError("Expected hands and pose from the same extraction")
    hand_stream = Stream.from_bytes(store.read(hands_id))
    pose_stream = Stream.from_bytes(store.read(pose_id)) if pose_id is not None else None
    if hand_stream.kind != "hands" or (pose_stream is not None and pose_stream.kind != "pose"):
        raise ValueError("Unexpected landmark stream kind")
    if expected_raw is not None and not np.array_equal(primary_hand(hand_stream), expected_raw):
        raise ValueError("Wrong hand projection")
    return hand_stream, pose_stream


def _estimate(plan: FeaturePlan, count: int) -> int:
    if type(count) is not int or count <= 0:
        raise ValueError("Expected a positive clip count")
    values = prod(plan.shape)
    size = 4 * values
    if for_plan(plan).requires_mask:
        size += values + 8 * plan.shape[0]
    if count * size > 2**53 - 1:
        raise ValueError("Estimate exceeds Studio integer precision")
    return count * size


def _stage(name: str, valid: NDArray[np.bool_]) -> Stage:
    return Stage(name=name, shape=valid.shape, valid=int(np.count_nonzero(valid)), total=valid.size)


def _desktop_stages(observed: FloatArray, version: DesktopVersion) -> list[Stage]:
    stages = desktop_preview(observed, version=version)
    return [_stage(name, np.isfinite(array)) for name, array in stages]


def _summary(
    plan: FeaturePlan, estimate: int, stages: list[Stage], valid: int | None = None
) -> Preview:
    return Preview(
        plan_sha256=plan.sha256,
        streams=plan.streams,
        channels=plan.channels,
        shape=plan.shape,
        valid=valid or 0,
        total=prod(plan.shape),
        excluded=int(valid is None),
        estimated_bytes=estimate,
        stages=tuple(stages),
    )


def preview_raw(store: ArtifactStore, plan: FeaturePlan, raw_id: str, *, count: int = 1) -> Preview:
    """Legacy single-hand NPY can establish only the exact desktop v1 and v2 layouts."""
    estimate = _estimate(plan, count)
    version = _DESKTOP.get(plan.groups[0].kind)
    if version is None:
        raise ValueError("Raw observations require a desktop plan")
    require_desktop(plan, version)
    verify_plan(plan)
    artifact = verify_landmarks(store, raw_id)
    observed = _observations(store.read(raw_id), artifact.sha256)
    if not np.isfinite(observed).all():
        raise ValueError("Nonfinite hand landmarks")
    stages = [_stage("observations", np.isfinite(observed))]
    if len(observed) < 10:
        return _summary(plan, estimate, stages)
    stages.extend(_desktop_stages(observed, version))
    return _summary(plan, estimate, stages, stages[-1].valid)


def preview_streams(
    store: ArtifactStore,
    plan: FeaturePlan,
    hands_id: str,
    pose_id: str | None = None,
    *,
    count: int = 1,
    expected_raw: FloatArray | None = None,
) -> Preview:
    """Summarize the selected track and each ordered group on the actual output clock."""
    estimate = _estimate(plan, count)
    verify_plan(plan)
    hands, pose = read_streams(store, plan, hands_id, pose_id, expected_raw=expected_raw)
    try:
        result = signals.transform(plan, hands, pose)
    except signals.InsufficientObservations:
        return _summary(plan, estimate, [])

    stages: list[Stage] = []
    start = 0
    for i, group in enumerate(plan.groups):
        version = _DESKTOP.get(group.kind)
        if version is not None and group.hand == "primary":
            observed = primary_hand(hands, track_id=result.primary_id)
            stages.append(_stage("observations", np.isfinite(observed)))
            stages.extend(_desktop_stages(observed, version))
        stop = start + len(group.layout(i))
        suffix = group.hand if version is not None else f"d{group.derivative}"
        stages.append(_stage(f"g{i}.{group.kind}.{suffix}", result.valid[:, start:stop]))
        start = stop
    return _summary(plan, estimate, stages, int(np.count_nonzero(result.valid)))
