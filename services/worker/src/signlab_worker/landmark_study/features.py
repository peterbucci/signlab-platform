"""Reuse #24 recipes and #75 timelines. No label participates in track selection."""

from collections import Counter
from math import dist

import numpy as np
from numpy.typing import NDArray
from signlab_contracts.features import FeaturePlan
from signlab_contracts.presets import presets

from signlab_worker.extraction.streams import Stream
from signlab_worker.extraction.views import _visible
from signlab_worker.features.signals import transform

NAMES = ("A", "A-image", "A-body", "A-arms", "B", "C", "D", "A-forearm", "C-distance", "C-torso")
MIN_ROWS = 10
MIN_PERCENT = 80
Float = NDArray[np.float32]
Mask = NDArray[np.bool_]

# The forearm must belong to the *same* hand as A. Changing primary to left/right
# according to a noisy handedness prediction could silently select a different track.
RECIPES = {
    name: plan.model_copy(update={"primary": "longest"})
    for name, plan in presets().items()
    if name != "v1"
}
# Evaluate each group once on a shared clock. Projection back into a named recipe
# is by group identity, never by width. A, A-image and B have a pose-free path.
HANDS = FeaturePlan(groups=(*RECIPES["A-image"].groups, RECIPES["B"].groups[-1]))
BODY = FeaturePlan(
    groups=tuple(
        dict.fromkeys(
            group for plan in RECIPES.values() if "pose" in plan.streams for group in plan.groups
        )
    )
)


def _columns(plan: FeaturePlan, union: FeaturePlan) -> list[int]:
    offsets = np.cumsum([0] + [len(g.layout(i)) for i, g in enumerate(union.groups)])
    return [
        col
        for group in plan.groups
        for i in (union.groups.index(group),)
        for col in range(offsets[i], offsets[i + 1])
    ]


COLUMNS = {
    name: _columns(plan, BODY if "pose" in plan.streams else HANDS)
    for name, plan in RECIPES.items()
}


def association(hands: Stream, pose: Stream, primary: int) -> tuple[str | None, bool]:
    """Choose one anatomical pose arm for the clip, or decline the orientation control."""
    votes: Counter[str] = Counter()
    uncertain = False
    for frame, body in zip(hands.frames, pose.frames, strict=True):
        for hand in frame.hands:
            if hand is None:
                continue
            uncertain |= hand.uncertain
            if hand.uncertain or hand.track_id != primary or not body.pose:
                continue
            wrist = hand.points[0]
            candidates = sorted(
                (dist((wrist.x, wrist.y), (point.x, point.y)), side)
                for side, point in zip(("left", "right"), body.pose[15:17], strict=True)
                if _visible(point)
            )
            if (
                candidates
                and candidates[0][0] <= 0.10
                and (len(candidates) == 1 or candidates[1][0] - candidates[0][0] >= 0.02)
            ):
                votes[candidates[0][1]] += 1
    if votes.total() >= MIN_ROWS:
        side, count = votes.most_common(1)[0]
        if 100 * count >= MIN_PERCENT * votes.total():
            return side, uncertain
    return None, uncertain


def extract(hands: Stream, pose: Stream) -> tuple[dict[str, Float], str | None, bool]:
    local = transform(HANDS, hands)
    body = transform(BODY, hands, pose)
    if (
        (local.primary_id, local.secondary_id) != (body.primary_id, body.secondary_id)
        or not np.array_equal(local.time_us, body.time_us)
        or not np.array_equal(local.values[:, :126], body.values[:, :126])
    ):
        raise ValueError("Unmatched primary tracks")
    side, uncertain = association(hands, pose, local.primary_id)
    values = {}
    for name in NAMES:
        key = name
        if name == "A-forearm":
            if side is None:
                values[name] = np.full(RECIPES["A-forearm-left"].shape, np.nan, np.float32)
                continue
            key = f"A-forearm-{side}"
        signals = body if "pose" in RECIPES[key].streams else local
        values[name] = signals.values[:, COLUMNS[key]]
    return values, side, uncertain


def supported(x: Float) -> Mask:
    """At least ten common grid rows, with every required coordinate and derivative."""
    return np.isfinite(x).all(axis=2).sum(axis=1) >= MIN_ROWS


def prepare(x: Float, train: Mask) -> tuple[Float, dict[str, list[float]]]:
    """Preserve A bit for bit. Standardize observed additions on matched training rows.

    In the supplemental block, a row with any missing channel contributes no offsets.
    Pass a separate validity bit so an absent row differs from a real mean observation.
    """
    if not train.any() or not supported(x[train]).all() or not np.isfinite(x[:, :, :126]).all():
        raise ValueError("Incomplete primary or training coverage")
    if x.shape[2] == 126:
        return x, {}
    extra = x[:, :, 126:]
    valid = np.isfinite(extra).all(axis=2)
    observed = extra[valid & train[:, None]]
    mean = observed.mean(axis=0, dtype=np.float64)
    scale = observed.std(axis=0, dtype=np.float64)
    scale[scale == 0] = 1
    z = np.zeros_like(extra)
    z[valid] = (extra[valid] - mean) / scale
    data = np.concatenate((x[:, :, :126], z, valid[:, :, None]), axis=2, dtype=np.float32)
    if not np.isfinite(data).all():
        raise ValueError("Nonfinite normalized observations")
    return data, {"mean": mean.tolist(), "scale": scale.tolist()}
