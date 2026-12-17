"""The held-out batch must have no influence on fitted feature statistics."""

import numpy as np
import pytest

from signlab_worker.training.inputs import Prepared
from signlab_worker.training.normalization import normalize_training

ELIGIBLE = "a" * 64


def examples(value: float = 7) -> Prepared:
    train = np.array([[[1, 5], [5, 5]], [[5, 5], [1, 5]]], dtype=np.float32)
    validation = np.full((1, 2, 2), value, dtype=np.float32)
    return Prepared(
        "fixture",
        (train, np.array([0, 1], dtype=np.int64)),
        (validation, np.array([1], dtype=np.int64)),
    )


def test_validation_outliers_cannot_change_training_or_fitted_statistics() -> None:
    data = examples()
    original = examples()
    result, stats = normalize_training(data, eligible_sha256=ELIGIBLE)
    other, refit = normalize_training(examples(-1e10), eligible_sha256=ELIGIBLE)
    assert stats.mean == (3, 5)
    assert stats.scale == (2, 1)
    assert stats == refit and stats.sha256 == refit.sha256
    assert result.dataset_id == data.dataset_id
    np.testing.assert_array_equal(result.train[0], other.train[0])
    np.testing.assert_array_equal(result.train[0], [[[-1, 0], [1, 0]], [[1, 0], [-1, 0]]])
    np.testing.assert_array_equal(result.validation[0], [[[2, 2], [2, 2]]])
    np.testing.assert_array_equal(data.train[0], original.train[0])
    np.testing.assert_array_equal(data.validation[0], original.validation[0])
    for source, transformed in ((data.train, result.train), (data.validation, result.validation)):
        assert transformed[0].dtype == np.float32
        np.testing.assert_array_equal(transformed[1], source[1])


def test_digest_binds_membership_and_training_values() -> None:
    data = examples()
    _, first = normalize_training(data, eligible_sha256=ELIGIBLE)
    _, shifted = normalize_training(data, eligible_sha256="b" * 64)
    data.train[0][0, 0, 0] = 100
    _, changed = normalize_training(data, eligible_sha256=ELIGIBLE)
    assert len({first.sha256, shifted.sha256, changed.sha256}) == 3
    with pytest.raises(ValueError, match="digest"):
        normalize_training(data, eligible_sha256="unknown")


@pytest.mark.parametrize("partition", ["train", "validation"])
def test_nonfinite_inputs_fail_closed(partition: str) -> None:
    data = examples()
    batch = data.train if partition == "train" else data.validation
    batch[0][0, 0, 0] = np.inf
    with pytest.raises(ValueError, match="feature batch"):
        normalize_training(data, eligible_sha256=ELIGIBLE)


def test_empty_or_mismatched_batches_cannot_broadcast() -> None:
    data = examples()
    features, targets = data.validation
    for bad in (features[:0], features[:, :, :1], features[:, 0]):
        invalid = Prepared(data.dataset_id, data.train, (bad, targets))
        with pytest.raises(ValueError, match="feature batch"):
            normalize_training(invalid, eligible_sha256=ELIGIBLE)


def test_finite_inputs_that_overflow_the_output_dtype_are_rejected() -> None:
    data = examples(1e30)
    data.train[0][:, :, 0] *= np.float32(1e-20)
    with pytest.raises(ValueError, match="Nonfinite"):
        normalize_training(data, eligible_sha256=ELIGIBLE)
