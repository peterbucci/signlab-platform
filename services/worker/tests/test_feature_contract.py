"""Check generated Studio inputs and the worker's model selection boundary."""

import pytest
from pydantic import ValidationError
from signlab_contracts.features import FeaturePlan, Group, parse_plan
from signlab_contracts.generate import TARGET, generated
from signlab_contracts.presets import presets

from signlab_worker.features.compatibility import (
    InputContract,
    for_plan,
    require_compatible,
    require_desktop,
)


def test_generated_studio_contracts_are_current() -> None:
    for name, content in generated().items():
        assert (TARGET / name).read_bytes() == content.encode("utf-8"), name


@pytest.mark.parametrize("name", presets())
def test_model_input_round_trip(name: str) -> None:
    plan = presets()[name]
    saved = for_plan(plan).model_dump_json()
    expected = InputContract.model_validate_json(saved)
    restored = parse_plan(plan.canonical())
    require_compatible(restored, expected)
    assert expected.shape == (30, len(expected.channels))
    assert expected.requires_mask is (name not in ("v1", "A"))


def test_two_raw_hands_cannot_replace_one_hand_with_velocity() -> None:
    raw = FeaturePlan(
        groups=tuple(
            Group(kind="position", axes="xyz", points=tuple(f"{hand}.{i}" for i in range(21)))
            for hand in ("primary", "secondary")
        )
    )
    desktop = presets()["A"]
    assert raw.shape == desktop.shape == (30, 126)
    assert raw.channels[63] == "g1.d0.secondary.0.x"
    assert desktop.channels[63] == "primary.0.velocity.x"
    with pytest.raises(ValueError, match="channels"):
        require_desktop(raw, "v2")
    with pytest.raises(ValueError, match="channels"):
        require_compatible(desktop, for_plan(raw))


def test_desktop_versions_are_not_interchangeable_even_with_identical_channels() -> None:
    v1, v2 = presets()["v1"], presets()["A"]
    assert v1.shape == v2.shape == (30, 126)
    assert v1.channels == v2.channels
    require_desktop(v1, "v1")
    require_desktop(v2, "v2")
    with pytest.raises(ValueError, match="plan_sha256"):
        require_desktop(v1, "v2")
    with pytest.raises(ValueError, match="plan_sha256"):
        require_desktop(v2, "v1")


def test_reordering_groups_changes_the_model_input() -> None:
    original = presets()["B"]
    reordered = FeaturePlan(groups=original.groups[::-1])
    assert original.shape == reordered.shape
    assert original.sha256 != reordered.sha256
    with pytest.raises(ValueError, match="channels"):
        require_compatible(reordered, for_plan(original))


def test_changed_reference_requires_new_plan_and_streams() -> None:
    image, shoulders = presets()["A-image"], presets()["A-body"]
    assert image.channels == shoulders.channels
    with pytest.raises(ValueError, match="streams"):
        require_compatible(shoulders, for_plan(image))


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("primary", "right"),
        ("max_gap_us", 90_000),
        ("max_age_us", 40_000),
    ],
)
def test_desktop_requires_exact_selection_and_clock(field: str, value: object) -> None:
    preset = presets()["A"]
    changed = FeaturePlan.model_validate({**preset.model_dump(), field: value})
    assert changed.sha256 != preset.sha256
    with pytest.raises(ValueError, match=field):
        require_desktop(changed, "v2")


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("shape", (64, 126)),
        ("channels", presets()["A"].channels[::-1]),
        ("streams", ("hands", "pose")),
        ("primary", "left"),
        ("max_gap_us", 99_999),
        ("max_age_us", 0),
        ("requires_mask", True),
    ],
)
def test_matching_digest_alone_cannot_override_model_requirements(
    field: str, value: object
) -> None:
    plan = presets()["A"]
    expected = InputContract.model_validate({**for_plan(plan).model_dump(), field: value})
    with pytest.raises(ValueError, match=field):
        require_compatible(plan, expected)


def test_masked_features_require_mask_support() -> None:
    plan = presets()["B"]
    expected = for_plan(plan)
    with pytest.raises(ValueError, match="requires_mask"):
        require_compatible(plan, expected.model_copy(update={"requires_mask": False}))
    with pytest.raises(ValidationError):
        InputContract.model_validate({**expected.model_dump(), "requires_mask": 1})
