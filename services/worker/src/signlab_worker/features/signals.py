"""Derive aligned, masked channels from an immutable pair of #75 image streams."""

from collections import Counter
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from signlab_contracts.features import FeaturePlan, Group

from signlab_worker.desktop_preprocessing import DesktopVersion, preprocess_desktop
from signlab_worker.extraction.streams import Stream
from signlab_worker.extraction.views import Timeline, hands_only, synchronized

_Matrix = NDArray[np.float64]
_Indices = NDArray[np.int64]
_Mask = NDArray[np.bool_]
_MIN_SCALE = 1e-6


class InsufficientObservations(ValueError):
    """A valid clip has too few reliable primary observations for this plan."""


@dataclass(frozen=True, eq=False)
class Signals:
    """Coordinates stay unmirrored. Missing values have both a false mask and a NaN."""

    values: NDArray[np.float32]
    valid: _Mask
    time_us: _Indices
    primary_id: int
    secondary_id: int | None


def _tracks(view: Timeline, rule: str) -> tuple[int, int | None, _Indices]:
    """Choose persistent identities once, never by detection order or per-frame side."""
    tracks: dict[int, list[int]] = {}
    votes: Counter[int] = Counter()
    for i, frame in enumerate(view.hand_slots):
        for hand in frame:
            if hand is None or hand.uncertain or hand.track_id is None:
                continue
            tracks.setdefault(hand.track_id, []).append(i)
            if hand.side is not None:
                votes[hand.track_id] += 1 if hand.side == rule else -1
    choices = [key for key in tracks if rule == "longest" or votes[key] > 0]
    if not choices:
        raise InsufficientObservations("No usable observations for the selected hand")
    primary = min(choices, key=lambda key: (-len(tracks[key]), key))
    rows = tracks[primary]
    if len(rows) < 10:
        raise InsufficientObservations("Too few hand observations")
    # A second track from another interval is never evidence of two simultaneous hands.
    observed = set(rows)
    overlaps = {
        k: len(observed.intersection(indices)) for k, indices in tracks.items() if k != primary
    }
    secondary = min(
        (k for k in overlaps if overlaps[k]), key=lambda k: (-overlaps[k], k), default=None
    )
    return primary, secondary, np.asarray(rows, dtype=np.int64)


def _points(
    view: Timeline, rows: _Indices, primary: int, secondary: int | None
) -> dict[str, _Matrix]:
    """Use original coordinates, before any per-hand normalization or resampling."""
    points = np.full((len(rows), view.xyz.shape[1], 3), np.nan)
    for j, i in enumerate(rows):
        for slot, hand in enumerate(view.hand_slots[i]):
            if hand is None or hand.uncertain or hand.track_id not in (primary, secondary):
                continue
            start = 0 if hand.track_id == primary else 21
            points[j, start : start + 21] = view.xyz[i, slot * 21 : (slot + 1) * 21]
    if points.shape[1] > 42:
        body = view.xyz[rows, 42:]
        # As in #75, unknown scores remain usable. Explicit low scores and offscreen
        # anchors are missing, so e.g. a single shoulder cannot define a torso frame.
        visible = ((body[:, :, :2] >= 0) & (body[:, :, :2] <= 1)).all(axis=2)
        for scores in (view.visibility, view.presence):
            visible &= ~(scores[rows, 42:] < 0.5)
        points[:, 42:] = np.where(visible[:, :, None], body, np.nan)
    return {
        f"{part}.{j}": points[:, start + j]
        for part, start, count in (("primary", 0, 21), ("secondary", 21, 21), ("pose", 42, 33))
        if start < points.shape[1]
        for j in range(count)
    }


def _norm(vector: _Matrix) -> _Matrix:
    return np.asarray(np.linalg.norm(vector, axis=1, keepdims=True))


def _reference(points: dict[str, _Matrix], name: str) -> _Matrix:
    if name in ("shoulders", "torso"):
        shoulders = (points["pose.11"] + points["pose.12"]) / 2
        if name == "shoulders":
            return shoulders
        hips = (points["pose.23"] + points["pose.24"]) / 2
        return (shoulders + hips) / 2
    if name.endswith("-wrist"):
        return points[name.removesuffix("-wrist") + ".0"]
    return points[name]


def _scale(points: dict[str, _Matrix], name: str) -> _Matrix:
    if name == "shoulder-width":
        width = _norm((points["pose.11"] - points["pose.12"])[:, :2])
    else:
        part = name.removesuffix("-hand")
        width = _norm(points[f"{part}.9"] - points[f"{part}.0"])
    return np.where(width > _MIN_SCALE, width, np.nan)


def _geometry(group: Group, points: dict[str, _Matrix]) -> _Matrix:
    dims = len(group.axes)
    selected = [points[key][:, :dims] for key in group.points]
    if group.kind == "position":
        if group.reference != "image":
            center = _reference(points, group.reference)[:, :dims]
            selected = [p - center for p in selected]
        result = np.concatenate(selected, axis=1)
    elif group.kind == "distance":
        result = _norm(selected[1] - selected[0])
    elif group.kind == "orientation":
        a, b, c, d = selected
        u, v = b - a, d - c
        length_u, length_v = _norm(u), _norm(v)
        usable = (length_u > _MIN_SCALE) & (length_v > _MIN_SCALE)
        den = np.where(usable, length_u * length_v, np.nan)
        cosine = np.sum(u * v, axis=1)
        sine = u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]
        result = np.column_stack((cosine, sine)) / den
    else:
        raise ValueError("Unsupported group")
    if group.scale != "none":
        result /= _scale(points, group.scale)
    return result


def _differentiate(values: _Matrix, order: int, times: _Matrix, linked: _Mask) -> _Matrix:
    """Use backward differences per second, with velocity located at interval midpoints."""
    for _ in range(order):
        seconds = np.diff(times) / 1_000_000
        derivative = np.diff(values, axis=0) / np.where(linked, seconds, np.nan)[:, None]
        values = np.vstack((np.full_like(values[:1], np.nan), derivative))
        times = np.concatenate((times[:1], (times[1:] + times[:-1]) / 2))
    return values


def _targets(times: _Matrix) -> _Matrix:
    # Match the float32 sample-index grid used in the desktop v1/v2 transforms.
    grid = np.linspace(0, len(times) - 1, 30, dtype=np.float32)
    return np.interp(grid, np.arange(len(times)), times)


def _sample(
    values: _Matrix, times: _Matrix, targets: _Matrix, linked: _Mask, max_age_us: int
) -> _Matrix:
    """Interpolate supported intervals only, never extrapolate over a dropout."""
    right = np.searchsorted(times, targets)
    left = np.maximum(right - 1, 0)
    exact = times[right] == targets
    distance = targets - times[left]
    age = np.minimum(distance, times[right] - targets)
    fraction = distance / np.maximum(times[right] - times[left], 1)
    rows = values[left] + (values[right] - values[left]) * fraction[:, None]
    rows[~linked[left] | (age > max_age_us)] = np.nan
    rows[exact] = values[right[exact]]
    return rows


def _desktop(
    version: DesktopVersion,
    hand: str,
    points: dict[str, _Matrix],
    times: _Matrix,
    targets: _Matrix,
    linked: _Mask,
    max_age_us: int,
) -> _Matrix:
    xyz = np.stack([points[f"{hand}.{j}"] for j in range(21)], axis=1).astype(np.float32)
    if hand == "primary":
        # Preserve the exact historical observed-frame path, even in a richer recipe.
        return preprocess_desktop(xyz, version=version).astype(np.float64)

    # Standardize independent, contiguous secondary runs. A missing or short run stays
    # masked. No replacement identity or zero hand can leak into a smoothing window.
    result = np.full((len(targets), 126), np.nan)
    present = np.isfinite(xyz[:, 0, 0])
    starts = np.flatnonzero(present & np.r_[True, ~(linked & present[:-1])])
    stops = np.flatnonzero(present & np.r_[~(linked & present[1:]), True]) + 1
    for start, stop in zip(starts, stops, strict=True):
        if stop - start < 10:
            continue
        local = preprocess_desktop(xyz[start:stop], version=version)
        clock = times[start:stop]
        grid = _targets(clock)
        inside = (targets >= clock[0]) & (targets <= clock[-1])
        dest = targets[inside]
        nearest = np.min(np.abs(clock[:, None] - dest), axis=0)
        aligned = np.column_stack([np.interp(dest, grid, col) for col in local.T])
        aligned[nearest > max_age_us] = np.nan
        result[inside] = aligned
    return result


def transform(plan: FeaturePlan, hands: Stream, pose: Stream | None = None) -> Signals:
    """Evaluate groups in declaration order on one primary track's 30-sample clock."""
    view = synchronized(hands, pose) if "pose" in plan.streams else hands_only(hands)
    primary, secondary, rows = _tracks(view, plan.primary)
    points = _points(view, rows, primary, secondary)
    stamps = [view.stamps[i].time_us for i in rows]
    if stamps[0] < -(2**63) or stamps[-1] >= 2**63:
        raise ValueError("Unsupported timestamp range")
    times = np.asarray([t - stamps[0] for t in stamps], dtype=np.float64)
    linked = (np.diff(rows) == 1) & (np.diff(times) <= plan.max_gap_us)
    targets = _targets(times)
    clock = np.rint(targets).astype(np.int64) + stamps[0]
    if np.any(np.diff(clock) <= 0):
        raise ValueError("Insufficient source time resolution")

    parts: list[_Matrix] = []
    try:
        with np.errstate(over="raise", invalid="raise"):
            for group in plan.groups:
                if group.kind in ("desktop-v1", "desktop-v2"):
                    version: DesktopVersion = "v1" if group.kind == "desktop-v1" else "v2"
                    parts.append(
                        _desktop(
                            version, group.hand, points, times, targets, linked, plan.max_age_us
                        )
                    )
                else:
                    raw = _geometry(group, points)
                    values = _differentiate(raw, group.derivative, times, linked)
                    parts.append(_sample(values, times, targets, linked, plan.max_age_us))
            output = np.concatenate(parts, axis=1, dtype=np.float32)
    except FloatingPointError as error:
        raise ValueError("Nonfinite derived features") from error
    valid = np.isfinite(output)
    for array in (output, valid, clock):
        array.setflags(write=False)
    return Signals(output, valid, clock, primary, secondary)
