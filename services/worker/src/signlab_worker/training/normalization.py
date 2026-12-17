"""Optional dataset statistics for future plans. Desktop v1 and v2 normalize per clip."""

import re
from dataclasses import asdict, dataclass

import numpy as np

from .inputs import Examples, Prepared
from .splits import digest_json


@dataclass(frozen=True)
class TrainingStatistics:
    """Keep the fitted values private. Record only the digest in a dataset version."""

    eligible_sha256: str
    mean: tuple[float, ...]
    scale: tuple[float, ...]

    @property
    def sha256(self) -> str:
        return digest_json({"format": "signlab-training-zscore/1", **asdict(self)})


def normalize_training(
    data: Prepared, *, eligible_sha256: str
) -> tuple[Prepared, TrainingStatistics]:
    """Fit one population z-score per feature across training clips and frames only.

    Pass the frozen split's eligible membership digest. Both partitions use the same
    training statistics. Constant training columns retain deviations in validation.
    """
    if not re.fullmatch("[0-9a-f]{64}", eligible_sha256):
        raise ValueError("Invalid eligible digest")
    train = data.train[0]
    for features, targets in (data.train, data.validation):
        if (
            features.ndim != 3
            or features.dtype != np.float32
            or not features.size
            or features.shape[1:] != train.shape[1:]
            or targets.shape != (len(features),)
            or not np.isfinite(features).all()
        ):
            raise ValueError("Invalid feature batch")

    rows = np.ascontiguousarray(train).reshape(-1, train.shape[-1])
    mean = rows.mean(axis=0, dtype=np.float64)
    scale = rows.std(axis=0, dtype=np.float64)
    scale[scale == 0] = 1
    stats = TrainingStatistics(eligible_sha256, tuple(mean.tolist()), tuple(scale.tolist()))

    def transform(batch: Examples) -> Examples:
        features, targets = batch
        try:
            with np.errstate(over="raise", invalid="raise", divide="raise"):
                return ((features - mean) / scale).astype(np.float32), targets
        except FloatingPointError as error:
            raise ValueError("Nonfinite standardized features") from error

    return Prepared(data.dataset_id, transform(data.train), transform(data.validation)), stats
