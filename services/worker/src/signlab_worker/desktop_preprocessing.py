"""Single-hand desktop features for offline training (v2) and live-path replay (v1)."""

import json
from pathlib import Path
from typing import Literal, TypedDict

import numpy as np
from numpy.typing import NDArray

DesktopVersion = Literal["v1", "v2"]
FloatArray = NDArray[np.float32]


class _Plan(TypedDict):
    format: str
    minimum_observed_frames: int
    sequence_length: int
    reference_landmark: int
    minimum_hand_scale: float
    zscore_epsilon: float


_CONTRACTS = Path(__file__).resolve().parents[4] / "packages/contracts/desktop"
_PLANS: dict[str, _Plan] = {
    version: json.loads(
        (_CONTRACTS / f"desktop-pos-vel-30-{version}.json").read_text(encoding="utf-8")
    )
    for version in ("v1", "v2")
}


def _resample(observations: FloatArray, length: int) -> FloatArray:
    # The live interpolation indices are float32, but np.interp computes in float64.
    source = np.arange(len(observations))
    target = np.linspace(0, len(observations) - 1, length, dtype=np.float32)
    columns = observations.reshape(len(observations), 63).T
    samples = [np.interp(target, source, column) for column in columns]
    return np.stack(samples, axis=1, dtype=np.float32)


def _center_and_scale(
    rows: FloatArray, version: DesktopVersion, plan: _Plan
) -> tuple[FloatArray, FloatArray]:
    reference = plan["reference_landmark"]
    if version == "v1":
        # Historical live checkpoints expect blockwise repetition in BOTH transforms.
        rows = rows - np.repeat(rows[:, :3], 21, axis=1)
        vector = rows[:, reference * 3 : reference * 3 + 3] - rows[:, :3]
        centered = rows - np.repeat(rows[:, :3], 21, axis=1)
    else:
        points = rows.reshape(-1, 21, 3)
        relative = points - points[:, :1, :]
        vector = relative[:, reference, :]
        centered = relative.reshape(-1, 63)
    scale = np.linalg.norm(vector, axis=1, keepdims=True)
    return centered, np.maximum(scale, np.float32(plan["minimum_hand_scale"]))


def preprocess_desktop(observations: FloatArray, *, version: DesktopVersion) -> FloatArray:
    """Transform observed, unmirrored image XYZ in capture order into 30 × 126 features.

    Select a compatible plan explicitly. Omit missing observations before calling.
    Both versions resample by observed index before centering and smoothing.
    """
    return _transform(observations, version, None)


def _transform(
    observations: FloatArray,
    version: DesktopVersion,
    snapshots: list[tuple[str, FloatArray]] | None,
) -> FloatArray:
    def capture(stage: str, values: FloatArray) -> None:
        # Training keeps no snapshots. Preview must survive later in-place operations.
        if snapshots is not None:
            snapshots.append((stage, values.copy()))

    plan = _PLANS.get(version)
    if plan is None or plan["format"] != f"signlab-desktop-preprocessing/{version[1:]}":
        raise ValueError("Unsupported desktop preprocessing version")
    if observations.dtype != np.float32 or observations.shape[1:] != (21, 3):
        raise ValueError("Expected float32 observations with shape (N, 21, 3)")
    if len(observations) < plan["minimum_observed_frames"]:
        raise ValueError("Too few hand observations")
    if not np.isfinite(observations).all():
        raise ValueError("Nonfinite hand landmarks")

    try:
        with np.errstate(over="raise", invalid="raise"):
            rows = _resample(observations, plan["sequence_length"])
            capture("resample", rows)
            positions, scale = _center_and_scale(rows, version, plan)
            capture("center", positions)
            positions /= scale
            capture("scale", positions)
            padded = np.pad(positions, ((1, 1), (0, 0)), mode="edge")
            smoothed = (padded[:-2] + padded[1:-1] + padded[2:]) / np.float32(3)
            capture("smooth", smoothed)
            # Central differences with one-sided endpoints, per resampled frame.
            velocity = np.gradient(smoothed, axis=0)
            features = np.concatenate((smoothed, velocity), axis=1, dtype=np.float32)
            capture("append-velocity", features)
            divisor = features.std(axis=0) + np.float32(plan["zscore_epsilon"])
            features -= features.mean(axis=0)
            features /= divisor
            capture("standardize", features)
            return features
    except FloatingPointError as error:
        raise ValueError("Nonfinite desktop features") from error
