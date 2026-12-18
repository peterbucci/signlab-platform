"""Cross-check #76 feature combinations on synthetic synchronized timelines."""

from dataclasses import replace

import numpy as np
import pytest
from signlab_contracts.presets import presets

from signlab_worker.desktop_preprocessing import preprocess_desktop
from signlab_worker.extraction.streams import FrameStamp, Hand, Point, Stream, StreamBuilder
from signlab_worker.extraction.views import primary_hand
from signlab_worker.features.signals import transform
from signlab_worker.landmark_study.features import (
    NAMES,
    RECIPES,
    association,
    extract,
    prepare,
    supported,
)


def _clip(
    *,
    shift: float = 0,
    swap: bool = False,
    second: bool = True,
    votes: str = "L" * 30,
    hidden: int | None = None,
) -> tuple[Stream, Stream]:
    hands, pose = StreamBuilder("hands"), StreamBuilder("pose")
    for i, vote in enumerate(votes):
        stamp = FrameStamp(i, i * 32_000)
        x = 0.25 + shift + i / 512
        # Distinct hand shapes, order-independent primary and intentionally wrong side labels.
        a = Hand(tuple(Point(x + j / 256, 0.25 + i * j / 8192, 0.0) for j in range(21)), "right")
        b = Hand(tuple(Point(0.75, 0.25 + j / 256, i * j / 8192) for j in range(21)), "left")
        pair = (b, a) if swap and i % 2 else (a, b)
        hands.add(stamp, pair if second else (a,))
        points = [Point(0.5, 0.125, 0.0)] * 33
        for j, y in ((11, 0.5), (13, 0.625), (23, 0.875)):
            points[j : j + 2] = [Point(0.25, y, 0.0), Point(0.75, y, 0.0)]
        left, right = a.points[0], b.points[0]
        if vote == "R":
            left, right = right, left
        elif vote == "?":
            right = replace(left, x=x + 0.01)
        elif vote == "-":
            left = replace(left, visibility=0.49)
        points[15:17] = [left, right]
        if hidden is not None:
            points[hidden] = replace(points[hidden], presence=0.1)
        pose.add(stamp, tuple(points))
    return hands.finish(), pose.finish()


@pytest.mark.parametrize(("vote", "arm"), [("L", "left"), ("R", "right")])
def test_each_fused_projection_matches_its_independent_recipe(vote: str, arm: str) -> None:
    hands, pose = _clip(votes=vote * 30)
    values, side, uncertain = extract(hands, pose)
    assert side == arm and not uncertain
    assert tuple(values) == NAMES
    for name, actual in values.items():
        key = f"{name}-{arm}" if name == "A-forearm" else name
        plan = presets()[key].model_copy(update={"primary": "longest"})
        assert RECIPES[key] == plan
        expected = transform(plan, hands, pose if "pose" in plan.streams else None)
        np.testing.assert_array_equal(actual, expected.values)
        np.testing.assert_array_equal(np.isfinite(actual), expected.valid)
        assert supported(actual[None]).item()
    np.testing.assert_array_equal(
        values["A"], preprocess_desktop(primary_hand(hands), version="v2")
    )


def test_translating_the_hand_changes_trajectory_but_preserves_local_shape() -> None:
    original, _, _ = extract(*_clip())
    moved, _, _ = extract(*_clip(shift=0.125))
    np.testing.assert_array_equal(original["A"], moved["A"])
    np.testing.assert_array_equal(original["B"], moved["B"])
    for name, offset in (("A-image", 0.125), ("A-body", 0.25)):
        np.testing.assert_array_equal(moved[name][:, 126] - original[name][:, 126], offset)
        np.testing.assert_array_equal(moved[name][:, 127:], original[name][:, 127:])


def test_reordering_raw_detections_keeps_both_tracks_and_trajectory_slots_stable() -> None:
    ordered, _, _ = extract(*_clip())
    swapped, _, _ = extract(*_clip(swap=True))
    assert not np.array_equal(ordered["B"][:, 126:], ordered["A"])
    for name in NAMES:
        np.testing.assert_array_equal(ordered[name], swapped[name])


@pytest.mark.parametrize(
    ("hidden", "unavailable"),
    [
        (11, {"A-body", "A-arms", "A-forearm", "C", "C-distance", "C-torso", "D"}),
        (13, {"A-arms", "A-forearm", "C", "C-distance", "C-torso", "D"}),
        (9, {"D"}),
        (23, {"C-torso"}),
    ],
)
def test_missing_anchors_only_exclude_dependent_plans(hidden: int, unavailable: set[str]) -> None:
    values, _, _ = extract(*_clip(hidden=hidden))
    assert {k for k, v in values.items() if not supported(v[None]).item()} == unavailable


def test_missing_second_hand_and_mismatched_timeline() -> None:
    hands, pose = _clip(second=False)
    values, _, _ = extract(hands, pose)
    assert np.isnan(values["B"][:, 126:]).all()
    assert {k for k, v in values.items() if not supported(v[None]).item()} == {
        "B",
        "C",
        "D",
        "C-distance",
        "C-torso",
    }
    with pytest.raises(ValueError, match="timelines"):
        extract(hands, replace(pose, frames=pose.frames[:-1]))


@pytest.mark.parametrize(
    ("votes", "expected"),
    [("L" * 8 + "RR", "left"), ("L" * 7 + "RRR", None), ("L" * 9 + "?-", None)],
)
def test_arm_vote_requires_ten_unambiguous_matches_and_eighty_percent_agreement(
    votes: str, expected: str | None
) -> None:
    hands, pose = _clip(votes=votes)
    assert association(hands, pose, 1) == (expected, False)
    if expected is None:
        values, _, _ = extract(hands, pose)
        assert not supported(values["A-forearm"][None]).item()


def test_uncertain_hand_does_not_cast_the_deciding_vote() -> None:
    hands, pose = _clip(votes="L" * 10)
    first = hands.frames[0]
    hand, other = first.hands
    assert hand is not None
    altered = replace(first, hands=(replace(hand, uncertain=True), other))
    changed = replace(hands, frames=(altered, *hands.frames[1:]))
    assert association(changed, pose, 1) == (None, True)


def test_only_complete_training_rows_fit_statistics_and_mask_distinguishes_real_zero() -> None:
    x = np.ones((3, 30, 130), np.float32)
    train = np.array([True, True, False])
    x[0, :20, 126:] = [np.nan, 900, 900, 900]
    x[0, 20:, 126] = 5
    x[2, :, 126:] = [2, 1, 1, 1]
    x[2, -1, 126:] = 1000
    data, stats = prepare(x, train)
    np.testing.assert_array_equal(data[:, :, :126], x[:, :, :126])
    np.testing.assert_array_equal(stats["mean"], [2, 1, 1, 1])
    np.testing.assert_allclose(stats["scale"], [np.sqrt(3), 1, 1, 1])
    np.testing.assert_array_equal(data[0, 0, 126:], [0, 0, 0, 0, 0])
    np.testing.assert_array_equal(data[2, 0, 126:], [0, 0, 0, 0, 1])
    baseline, stats = prepare(x[:, :, :126], train)
    assert baseline.shape == (3, 30, 126) and not stats
    x[0, 20, 129] = np.nan
    np.testing.assert_array_equal(supported(x), [False, True, True])
    with pytest.raises(ValueError, match="coverage"):
        prepare(x, train)
