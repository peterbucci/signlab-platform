"""Check a feature recipe against the input expected by a trainer or checkpoint."""

from typing import Literal

from pydantic import BaseModel, ConfigDict
from signlab_contracts.features import Digest, FeaturePlan
from signlab_contracts.presets import presets

from signlab_worker.desktop_preprocessing import DesktopVersion


class InputContract(BaseModel):
    """Bind the model to an exact recipe, including its ordered channels and clock."""

    model_config = ConfigDict(strict=True, extra="forbid", frozen=True, hide_input_in_errors=True)

    plan_sha256: Digest
    shape: tuple[int, int]
    channels: tuple[str, ...]
    streams: tuple[str, ...]
    primary: Literal["longest", "left", "right"]
    max_gap_us: int
    max_age_us: int
    requires_mask: bool


def for_plan(plan: FeaturePlan) -> InputContract:
    # Only the primary desktop path resamples a dense sequence of observed frames.
    # Supplemental channels need a validity mask even if a particular clip has no gaps.
    return InputContract(
        plan_sha256=plan.sha256,
        shape=plan.shape,
        channels=plan.channels,
        streams=plan.streams,
        primary=plan.primary,
        max_gap_us=plan.max_gap_us,
        max_age_us=plan.max_age_us,
        requires_mask=any(
            group.hand == "secondary" or group.kind not in ("desktop-v1", "desktop-v2")
            for group in plan.groups
        ),
    )


def require_compatible(plan: FeaturePlan, expected: InputContract) -> None:
    """Compare with independently saved requirements before training or loading weights."""
    actual = for_plan(plan)
    mismatches = [
        name
        for name in InputContract.model_fields
        if getattr(actual, name) != getattr(expected, name)
    ]
    if mismatches:
        raise ValueError("Incompatible model input fields " + ", ".join(mismatches))


def require_desktop(plan: FeaturePlan, version: DesktopVersion) -> None:
    """The two desktop versions share a layout but use different transforms."""
    if version not in ("v1", "v2"):
        raise ValueError("Unsupported desktop preprocessing version")
    expected = presets()["v1" if version == "v1" else "A"]
    require_compatible(plan, for_plan(expected))
