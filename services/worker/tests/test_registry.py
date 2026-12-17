"""Check the classifier registry and input boundary before any fitting."""

import sys
from unittest.mock import patch

import numpy as np
import pytest
from signlab_contracts.architectures import presets
from signlab_contracts.presets import presets as feature_plans

from signlab_worker.features.compatibility import for_plan
from signlab_worker.training import registry
from signlab_worker.training.graphs import PRESETS
from signlab_worker.training.inputs import LABELS, Examples, Prepared


def test_registry_matches_all_seven_families_and_only_three_desktop_references() -> None:
    families = registry.FAMILIES
    assert len(families) == 7
    assert {key: registry.preset(key) for key in families} == presets()
    assert {key for key, item in families.items() if item.mixes_future_rows} == {
        "cnn-transformer-v1",
        "transformer-v1",
    }
    assert registry.REFERENCES == {f"{key}-v1": key for key in PRESETS}
    assert families["dense-459-v1"].name == "Dense + Attention 459"
    assert "mamba-v1" not in registry.REFERENCES


@pytest.mark.parametrize("key", ["mamba", "run-000459", "dense-459", "mamba-v2"])
def test_archived_or_unknown_keys_cannot_select_a_classifier(key: str) -> None:
    with pytest.raises(ValueError, match="Unsupported"):
        registry.preset(key)


@pytest.mark.parametrize("key", ["dense-459-v1", "mamba-v1"])
def test_copied_unknown_settings_are_rejected_before_build(key: str) -> None:
    copied = registry.preset(key).model_copy(update={"weights": "legacy"})
    with pytest.raises(ValueError, match="Extra inputs"):
        registry.build(copied)


def test_missing_selective_runtime_reports_mamba_unavailable_without_fallback() -> None:
    import keras

    assert keras.backend.backend() == "tensorflow"
    module = "signlab_worker.training.selective"
    with patch.dict(sys.modules, {module: None}), patch.object(registry, "build_model") as legacy:
        with pytest.raises(registry.Unavailable, match="mamba-v1") as error:
            registry.build(registry.preset("mamba-v1"))
        assert isinstance(error.value.__cause__, ImportError)
        assert error.value.__cause__.name == module
        legacy.assert_not_called()


@pytest.fixture
def experiment() -> registry.Experiment:
    return registry.Experiment(
        plan="v2",
        split="groups-1",
        seed=42,
        architecture=registry.preset("gru-v1"),
        features=registry.baseline(),
        label_order=LABELS,
        dataset_version="a" * 64,
        receipt_sha256="b" * 64,
    )


def test_experiment_round_trip_pins_the_v2_recipe_and_vocabulary(
    experiment: registry.Experiment,
) -> None:
    assert experiment.features == for_plan(feature_plans()["A"])
    assert registry.Experiment.model_validate_json(experiment.model_dump_json()) == experiment
    for change in ({"plan": "v1"}, {"label_order": LABELS[::-1]}):
        with pytest.raises(ValueError, match="vocabulary"):
            registry.Experiment.model_validate({**experiment.model_dump(), **change})


@pytest.mark.parametrize(
    "change",
    [
        {"plan_sha256": feature_plans()["v1"].sha256},
        {"shape": (64, 126)},
        {"requires_mask": True},
        {"streams": ("hands", "pose")},
        {"channels": registry.baseline().channels[::-1]},
    ],
)
def test_experiment_rejects_feature_substitutions(
    experiment: registry.Experiment, change: dict[str, object]
) -> None:
    fields = experiment.model_dump()
    fields["features"].update(change)
    with pytest.raises(ValueError, match="Incompatible model input"):
        registry.Experiment.model_validate(fields)


_X = np.ones((6, 30, 126), dtype=np.float32)
_Y = np.array([0, 1, 2, 3, 4, 0], dtype=np.int64)


def test_examples_accept_unmasked_finite_inputs_with_repeated_labels() -> None:
    registry.validate_examples(Prepared("fixture", (_X, _Y), (_X[:5], _Y[:5])))


@pytest.mark.parametrize(
    "bad",
    [
        pytest.param((_X.astype(np.float64), _Y), id="feature-dtype"),
        pytest.param((_X, _Y.astype(np.int32)), id="label-dtype"),
        pytest.param((_X[:, :, :63], _Y), id="wrong-width"),
        pytest.param((np.ones((6, 64, 126), dtype=np.float32), _Y), id="wrong-clock"),
        pytest.param((_X, _Y[:-1]), id="missing-target"),
        pytest.param((_X, _Y[:, None]), id="target-rank"),
        pytest.param((np.full_like(_X, np.nan), _Y), id="nan"),
        pytest.param((np.full_like(_X, np.inf), _Y), id="infinity"),
        pytest.param((np.ma.array(_X, mask=_X == 1), _Y), id="masked-features"),
        pytest.param((_X, np.ma.array(_Y, mask=_Y == 0)), id="masked-labels"),
        pytest.param((_X[:4], _Y[:4]), id="missing-class"),
        pytest.param((_X, np.array([0, 1, 2, 3, 4, -1], dtype=np.int64)), id="negative"),
        pytest.param((_X, np.arange(6, dtype=np.int64)), id="out-of-range"),
    ],
)
def test_invalid_examples_rejected_in_either_partition(bad: Examples) -> None:
    good = (_X, _Y)
    for data in (Prepared("fixture", bad, good), Prepared("fixture", good, bad)):
        with pytest.raises(ValueError, match="desktop features"):
            registry.validate_examples(data)
