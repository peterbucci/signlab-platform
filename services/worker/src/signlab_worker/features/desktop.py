"""Guard desktop feature caching with the same frozen tensors as the browser tests."""

import hashlib
import json

import numpy as np

from signlab_worker import desktop_preprocessing as desktop
from signlab_worker.desktop_preprocessing import DesktopVersion, FloatArray

# Pin the reviewed files themselves. Some contract fields, such as the minimum
# hand scale and recipe name, may not affect any of the three example tensors.
_PLANS = {
    "v1": "5c3c9743d7bf975b7020621fa6a48e58388a800adad928bf41e3caa65d9a56cf",
    "v2": "437a2b2def9ecad547bff1d1602dd0768478dd56a1115abd7d01478e7db052da",
}
_GOLDENS = "ac3ab377b3a8221a9551043d44b86f4e71eb1142ba3776990959ffe28ebc7709"


def _pinned(name: str, expected: str) -> bytes:
    raw = (desktop._CONTRACTS / name).read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError("Changed desktop feature contract")
    return raw


def _example(length: int) -> FloatArray:
    # Same coordinates as syntheticHand in desktopPreprocessing.test.ts.
    i, j = np.indices((length, 21))
    x = 0.42 + 0.001 * (i * 7 + j * 4 + (i * j) % 9)
    y = 0.64 - 0.005 * j + 0.001 * ((i * 3 + j * j) % 17)
    z = -0.001 * (2 * j + (i * j) % 7)
    return np.stack((x, y, z), axis=-1).astype(np.float32)


def verify_desktop(version: DesktopVersion) -> None:
    """Run once per requested version before resolving or publishing a batch."""
    if version not in _PLANS:
        raise ValueError("Unsupported desktop preprocessing version")
    plan = _pinned(f"desktop-pos-vel-30-{version}.json", _PLANS[version])
    if desktop._PLANS.get(version) != json.loads(plan):
        raise ValueError("Loaded desktop feature contract differs from disk")
    goldens = json.loads(_pinned("feature-goldens.json", _GOLDENS))[version]
    for length in (10, 30, 43):
        result = desktop.preprocess_desktop(_example(length), version=version)
        if (
            result.shape != (30, 126)
            or result.dtype != np.float32
            or not result.flags.c_contiguous
            or hashlib.sha256(result.astype("<f4", copy=False).tobytes()).hexdigest()
            != goldens[str(length)]
        ):
            raise ValueError("Desktop feature parity failed")


def desktop_preview(
    observations: FloatArray, *, version: DesktopVersion
) -> tuple[tuple[str, FloatArray], ...]:
    """Capture independent private snapshots from the training transform itself."""
    stages: list[tuple[str, FloatArray]] = []
    desktop._transform(observations, version, stages)
    return tuple(stages)
