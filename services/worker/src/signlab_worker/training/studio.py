"""Decode immutable Studio settings into existing #98 contracts. Never build or fit here."""

from signlab_contracts.model_stage import Configuration
from signlab_storage.records import digest

from .inputs import Manifest, _check_split
from .registry import Experiment
from .splits import SplitReceipt


def validate_settings(raw: bytes, *, order: bytes, receipt: bytes) -> tuple[Experiment, ...]:
    """Require the #24 order and #25 receipt, with one validated schedule per seed."""
    import json

    settings = Configuration.model_validate_json(raw)
    binding = settings.binding
    projection = json.loads(order)
    if (
        projection["format"] != "studio-projection/1"
        or digest(projection) != binding.order
        or projection["contract"] != binding.features
        or projection["binding"] != binding.sources
    ):
        raise ValueError("Changed input projection")
    arm = Manifest.model_validate_json(json.dumps(projection["manifest"]))
    split = SplitReceipt.verified(receipt, binding.split)
    _check_split(arm)
    split.require_arm(arm)
    if (
        arm.format != "signlab-desktop-training/1"
        or split.grouping != "explicit"
        or split.unknown_sessions != 0
        or arm.plan != binding.features["plan_sha256"]
        or split.eligible_sha256 != binding.eligible_sha256
        or split.source_sha256 != arm.dataset_id
    ):
        raise ValueError("Changed plan or split")
    return tuple(
        Experiment.model_validate_json(
            json.dumps(
                {
                    "plan": "v2",
                    "split": binding.split,
                    "seed": seed,
                    "threads": settings.training.threads,
                    "epochs": settings.training.epochs,
                    "architecture": settings.architecture.model_dump(),
                    "features": binding.features,
                    "label_order": binding.label_order,
                    "dataset_version": binding.dataset_version,
                    "receipt_sha256": binding.split,
                }
            )
        )
        for seed in settings.training.seeds
    )
