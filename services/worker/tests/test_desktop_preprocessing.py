"""Cross-check the training transform against the browser's complete synthetic tensors."""

import hashlib
import json
from pathlib import Path
from typing import cast

import numpy as np
import pytest
from numpy.typing import NDArray

from signlab_worker.desktop_preprocessing import DesktopVersion, preprocess_desktop

CONTRACTS = Path(__file__).resolve().parents[3] / "packages/contracts/desktop"
GOLDENS = json.loads((CONTRACTS / "feature-goldens.json").read_text(encoding="utf-8"))


def synthetic_hand(length: int) -> NDArray[np.float32]:
    # Same deterministic coordinates as desktopPreprocessing.test.ts.
    i, j = np.indices((length, 21))
    x = 0.42 + 0.001 * (i * 7 + j * 4 + (i * j) % 9)
    y = 0.64 - 0.005 * j + 0.001 * ((i * 3 + j * j) % 17)
    z = -0.001 * (2 * j + (i * j) % 7)
    return np.stack((x, y, z), axis=-1).astype(np.float32)


@pytest.mark.parametrize("version", ["v1", "v2"])
@pytest.mark.parametrize("length", [10, 30, 43])
def test_frozen_tensor(version: DesktopVersion, length: int) -> None:
    observations = synthetic_hand(length)
    observations.flags.writeable = False
    features = preprocess_desktop(observations, version=version)
    assert features.shape == (30, 126)
    assert features.dtype == np.float32 and features.flags.c_contiguous
    digest = hashlib.sha256(features.astype("<f4").tobytes()).hexdigest()
    assert digest == GOLDENS[version][str(length)]


@pytest.mark.parametrize("length", [10, 30, 43])
def test_v2_centers_all_axes_before_velocity(length: int) -> None:
    observations = synthetic_hand(length)
    offset = np.array([-0.05, 0.03, 0.1], dtype=np.float32)
    original = preprocess_desktop(observations, version="v2")
    shifted = preprocess_desktop(observations + offset, version="v2")
    np.testing.assert_array_equal(original[:, [0, 1, 2, 63, 64, 65]], 0)
    np.testing.assert_allclose(shifted, original, atol=5e-5, rtol=0)


def test_v2_coincident_wrist_and_reference() -> None:
    observations = synthetic_hand(10)
    observations[:, 9] = observations[:, 0]
    features = preprocess_desktop(observations, version="v2")
    assert np.isfinite(features).all()
    np.testing.assert_array_equal(features[:, 27:30], 0)


def test_rejects_incompatible_inputs() -> None:
    observations = synthetic_hand(10)
    with pytest.raises(ValueError, match="version"):
        preprocess_desktop(observations, version=cast(DesktopVersion, "v3"))
    with pytest.raises(ValueError, match="shape"):
        preprocess_desktop(observations.reshape(10, 63), version="v2")
    with pytest.raises(ValueError, match="float32"):
        preprocess_desktop(observations.astype(np.float64), version="v2")
    with pytest.raises(ValueError, match="Too few"):
        preprocess_desktop(observations[:9], version="v2")
    observations[2, 1, 0] = np.nan
    with pytest.raises(ValueError, match="Nonfinite"):
        preprocess_desktop(observations, version="v2")
